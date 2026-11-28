import express from 'express';
import { createChatHub, PHOTO_URL } from '../chat.mjs';
import { createTiktok } from '../tiktok.mjs';
import { createFacebook } from '../facebook.mjs';
import { createHostBot } from '../host-bot.mjs';
import { createTestPlayers } from '../test-players.mjs';
import { createYoutube } from '../youtube.mjs';
import { createOpenTdb } from './opentdb.mjs';
import { createArabicTrivia } from './trivia-ar.mjs';
import { createGameLanguage } from './lang.mjs';
import { createTrivia } from './trivia.mjs';
import { createCards } from './cards.mjs';
import { createFirst } from './first.mjs';
import { createBoss } from './boss.mjs';
import { createStats } from '../stats.mjs';

/**
 * Games + chat: REST controls for the studio and an events socket that pushes
 * live game state to the overlay pages (role=overlay) and the studio (role=studio).
 */
export async function mountGames(app, { wrap, baseUrl, ingest }) {
  const chat = createChatHub();
  const clients = new Map(); // ws -> role
  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

  // The games' language (English or Arabic): questions, bosses, cards, overlays, the host bot.
  const lang = await createGameLanguage();
  const sources = { en: createOpenTdb(), ar: createArabicTrivia() };
  const questions = {
    fetchQuestions: (o) => sources[lang.get()].fetchQuestions(o),
    listCategories: () => sources[lang.get()].listCategories(),
  };

  let players = null;
  const trivia = await createTrivia({
    chat,
    questions,
    lang,
    onChange: () => {
      players?.onTriviaChange();
      broadcastTrivia();
    },
  });
  // Fan Cards: state changes only when a card starts/ends or the line changes.
  const cards = await createCards({ chat, lang, onChange: () => { players?.onCardsChange(); broadcastCards(); } });
  const cardsMsg = () => ({ type: 'cards', state: { ...cards.state(), testPlayers: players?.count() ?? 0 } });
  function broadcastCards() {
    const msg = cardsMsg();
    for (const [ws, role] of clients) if (role === 'studio') send(ws, msg);
  }

  // Which Came First?: every page (overlay and studio) gets the same state; the answer stays hidden until the reveal.
  const first = await createFirst({ chat, lang, onChange: () => { players?.onFirstChange(); broadcastFirst(); } });
  const firstMsg = () => ({ type: 'first', state: { ...first.state(), testPlayers: players?.count() ?? 0 } });
  function broadcastFirst() {
    const msg = firstMsg();
    for (const [ws] of clients) send(ws, msg);
  }
  setInterval(() => clients.size && broadcastFirst(), 5000).unref(); // keeps countdowns honest

  // Boss Raid: same for every page; hits arrive fast, so the game coalesces its updates.
  const boss = await createBoss({ chat, lang, onChange: () => { players?.onBossChange(); broadcastBoss(); } });
  const bossMsg = () => ({ type: 'boss', state: { ...boss.state(), testPlayers: players?.count() ?? 0 } });
  function broadcastBoss() {
    const msg = bossMsg();
    for (const [ws] of clients) send(ws, msg);
  }
  setInterval(() => clients.size && broadcastBoss(), 5000).unref();

  players = createTestPlayers({ chat, trivia, cards, first, boss, lang });
  lang.subscribe(() => {
    trivia.languageChanged(); // drops English questions queued for later, re-fetches in the new language
    broadcastCards();
    broadcastFirst();
    broadcastBoss();
  });

  // The round games all read chat answers (A–D, 1/2, any message), so only one runs at a time:
  // starting one stops the others. Fan Cards runs alongside any of them.
  const ROUND_GAMES = {
    trivia: { name: 'Trivia', running: () => !['idle', 'finished'].includes(trivia.publicState().phase), start: () => trivia.start(), stop: () => trivia.stop() },
    first: { name: 'Which Came First?', running: () => first.state().phase !== 'idle', start: () => first.start(), stop: () => first.stop() },
    boss: { name: 'Boss Raid', running: () => boss.running(), start: () => boss.start(), stop: () => boss.stop() },
  };
  function startGame(id) {
    const stopped = [];
    for (const [other, g] of Object.entries(ROUND_GAMES)) {
      if (other !== id && g.running()) { g.stop(); stopped.push(g.name); }
    }
    ROUND_GAMES[id].start();
    return { ok: true, stopped };
  }

  let youtube = null; // onChange can fire before createYoutube resolves
  youtube = await createYoutube({ chat, baseUrl, onChange: () => youtube && broadcastStudio({ type: 'youtube', status: youtube.status() }) });
  function broadcastStudio(msg) {
    for (const [ws, role] of clients) if (role === 'studio') send(ws, msg);
  }

  let tiktok = null;
  tiktok = await createTiktok({ chat, onChange: () => tiktok && broadcastStudio({ type: 'tiktok', status: tiktok.status() }) });

  let facebook = null;
  facebook = await createFacebook({ chat, onChange: () => facebook && broadcastStudio({ type: 'facebook', status: facebook.status() }) });

  // The host bot: a clearly named helper in the live chat (game moments, !games, rare tips).
  let bot = null;
  bot = createHostBot({ chat, youtube, facebook, lang, games: { trivia, first, boss, cards }, onChange: () => bot && broadcastStudio({ type: 'bot', state: bot.state() }) });

  // Stream stats panel: viewers, chat, likes, views, health over the stream.
  const stats = await createStats({ chat, ingest, youtube, cards, onChange: () => broadcastStudio({ type: 'stats', state: stats.state() }) });

  function broadcastTrivia() {
    const pub = { type: 'trivia', state: trivia.publicState() };
    const full = { type: 'trivia', state: { ...trivia.studioState(), testPlayers: players.count() } };
    for (const [ws, role] of clients) send(ws, role === 'studio' ? full : pub);
  }
  // Keep countdowns honest across clock drift and late joiners.
  setInterval(() => clients.size && broadcastTrivia(), 5000).unref();

  chat.subscribe((msg) => {
    for (const [ws, role] of clients) if (role === 'studio') send(ws, { type: 'chat', msg });
  }, { bots: true });

  const json = express.json();
  const r = express.Router();
  r.get('/trivia', (_req, res) => res.json({ ...trivia.studioState(), testPlayers: players.count() }));
  r.get('/trivia/categories', wrap(async (_req, res) => res.json(await trivia.categories())));
  r.post('/trivia/start', (_req, res) => res.json(startGame('trivia')));
  r.post('/trivia/next', (_req, res) => { trivia.next(); res.json({ ok: true }); });
  r.post('/trivia/stop', (_req, res) => { trivia.stop(); res.json({ ok: true }); });
  r.post('/trivia/reset-scores', (_req, res) => { trivia.resetScores(); res.json({ ok: true }); });
  r.put('/trivia/settings', json, (req, res) => res.json(trivia.updateSettings(req.body || {})));
  r.get('/first', (_req, res) => res.json(firstMsg().state));
  r.post('/first/start', (_req, res) => res.json(startGame('first')));
  r.post('/first/next', (_req, res) => { first.next(); res.json({ ok: true }); });
  r.post('/first/stop', (_req, res) => { first.stop(); res.json({ ok: true }); });
  r.post('/first/reset-scores', (_req, res) => { first.resetScores(); res.json({ ok: true }); });
  r.put('/first/settings', json, (req, res) => res.json(first.updateSettings(req.body || {})));
  r.get('/boss', (_req, res) => res.json(bossMsg().state));
  r.post('/boss/start', (_req, res) => res.json(startGame('boss')));
  r.post('/boss/next', (_req, res) => { boss.next(); res.json({ ok: true }); });
  r.post('/boss/stop', (_req, res) => { boss.stop(); res.json({ ok: true }); });
  r.post('/boss/reset-scores', (_req, res) => { boss.resetScores(); res.json({ ok: true }); });
  r.put('/boss/settings', json, (req, res) => res.json(boss.updateSettings(req.body || {})));
  r.post('/cards/start', (_req, res) => { cards.start(); res.json({ ok: true }); });
  r.post('/cards/stop', (_req, res) => { cards.stop(); res.json({ ok: true }); });
  r.post('/cards/reset', (_req, res) => { cards.reset(); res.json({ ok: true }); });
  r.post('/cards/print', json, (req, res) => res.json({ ok: cards.printFor(String(req.body?.name || 'You').slice(0, 60)) }));
  r.put('/cards/settings', json, (req, res) => res.json(cards.updateSettings(req.body || {})));
  r.get('/language', (_req, res) => res.json({ lang: lang.get() }));
  r.put('/language', json, wrap(async (req, res) => res.json({ lang: await lang.set(req.body?.lang) })));
  r.put('/test-players', json, (req, res) => {
    const n = players.setCount(req.body?.count);
    broadcastTrivia();
    broadcastCards();
    broadcastFirst();
    broadcastBoss();
    res.json({ count: n });
  });
  app.use('/api/games', r);

  app.post('/api/chat/test', json, (req, res) => {
    const author = String(req.body?.author || 'You').trim() || 'You';
    chat.publish({ author, authorId: `test-${author}`, text: req.body?.text, photo: req.body?.photo, role: req.body?.role, source: 'test' });
    res.json({ ok: true });
  });
  app.get('/api/bot', (_req, res) => res.json(bot.state()));
  app.put('/api/bot', json, wrap(async (req, res) => { await bot.updateSettings(req.body || {}); res.json(bot.state()); }));
  app.get('/api/chat/recent', (_req, res) => res.json(chat.recent()));
  // "Show on stream": a chat message drawn over the program for 8 seconds (by the engine / the streaming window).
  app.post('/api/chat/highlight', json, (req, res) => {
    const b = req.body || {};
    const h = {
      id: String(b.id || Date.now()).slice(0, 80), author: String(b.author || '').trim().slice(0, 60), text: String(b.text || '').trim().slice(0, 200),
      role: ['host', 'mod', 'member'].includes(b.role) ? b.role : '', until: Date.now() + 8000,
    };
    if (!h.author || !h.text) return res.status(400).json({ error: 'Pick a chat message to show.' });
    for (const [ws] of clients) send(ws, { type: 'highlight', h });
    res.json({ ok: true });
  });

  // Viewers' profile pictures, served from this origin: the studio can't draw
  // images straight from YouTube's servers into the stream (Chrome would mark
  // the canvas cross-origin and refuse to encode it).
  const avatars = new Map(); // url -> { type, body }
  app.get('/api/avatar', wrap(async (req, res) => {
    const u = String(req.query.u || '');
    if (!PHOTO_URL.test(u)) throw new Error('Not a profile picture URL.');
    let hit = avatars.get(u);
    if (!hit) {
      const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !type.startsWith('image/')) throw new Error('Could not load the picture.');
      const body = Buffer.from(await r.arrayBuffer());
      if (body.length > 2_000_000) throw new Error('Picture too large.');
      hit = { type, body };
      avatars.set(u, hit);
      if (avatars.size > 500) avatars.delete(avatars.keys().next().value);
    }
    res.set({ 'Content-Type': hit.type, 'Cache-Control': 'max-age=86400' }).send(hit.body);
  }));

  // ---- YouTube ----
  const yt = express.Router();
  yt.get('/status', (_req, res) => res.json(youtube.status()));
  yt.put('/credentials', json, wrap(async (req, res) => { await youtube.setCredentials(req.body || {}); res.json(youtube.status()); }));
  yt.post('/import-deck', wrap(async (_req, res) => { await youtube.importFromDeck(); res.json(youtube.status()); }));
  // Read the chat of your current live broadcast (e.g. started from YouTube Studio).
  yt.post('/chat/start', json, wrap(async (req, res) => { await youtube.startChat(req.body?.video); res.json(youtube.status()); }));
  yt.post('/chat/stop', (_req, res) => { youtube.stopChat(); res.json(youtube.status()); });
  yt.post('/disconnect', wrap(async (_req, res) => { await youtube.disconnect(); res.json(youtube.status()); }));
  // Opened in a browser tab: sends you to Google's sign-in page.
  yt.get('/connect', (_req, res) => {
    try { res.redirect(youtube.authUrl()); } catch (e) { res.status(400).send(page('YouTube', e.message)); }
  });
  // The studio runs on another machine: the user pastes the address Google sent them to.
  yt.post('/finish', json, wrap(async (req, res) => { await youtube.finishFromAddress(req.body?.address); res.json(youtube.status()); }));
  app.use('/api/youtube', yt);

  // ---- TikTok (chat only; streaming to TikTok is plain RTMP) ----
  const tt = express.Router();
  tt.get('/status', (_req, res) => res.json(tiktok.status()));
  tt.put('/user', json, wrap(async (req, res) => { await tiktok.setUser(req.body?.user); res.json(tiktok.status()); }));
  tt.post('/chat/start', wrap(async (_req, res) => { tiktok.startChat(); res.json(tiktok.status()); }));
  tt.post('/chat/stop', (_req, res) => { tiktok.stopChat(); res.json(tiktok.status()); });
  app.use('/api/tiktok', tt);

  // ---- Facebook (Page chat via your own Meta app; streaming is RTMPS with the Live Producer key) ----
  const fb = express.Router();
  fb.get('/status', (_req, res) => res.json(facebook.status()));
  fb.put('/credentials', json, wrap(async (req, res) => { await facebook.setCredentials(req.body || {}); res.json(facebook.status()); }));
  fb.put('/page', json, wrap(async (req, res) => { await facebook.setPage(req.body?.pageId); res.json(facebook.status()); }));
  fb.post('/chat/start', wrap(async (_req, res) => { facebook.startChat(); res.json(facebook.status()); }));
  fb.post('/chat/stop', (_req, res) => { facebook.stopChat(); res.json(facebook.status()); });
  fb.post('/disconnect', wrap(async (_req, res) => { await facebook.disconnect(); res.json(facebook.status()); }));
  // Opened in a browser tab with the studio's own address: Facebook sends the browser back there.
  fb.get('/connect', (req, res) => {
    try { res.redirect(facebook.authUrl(req.query.origin)); } catch (e) { res.status(400).send(page('Facebook', e.message)); }
  });
  app.use('/api/facebook', fb);
  app.get('/oauth/facebook/callback', async (req, res) => {
    try {
      await facebook.finishAuth(req.query);
      res.send(page('Facebook connected', `Connected to ${facebook.status().pageName || 'your Page'}. You can close this tab and return to vStream.`));
    } catch (e) {
      res.status(400).send(page('Facebook sign-in failed', e.message));
    }
  });
  app.get('/oauth/youtube/callback', async (req, res) => {
    try {
      await youtube.finishAuth(req.query);
      const phone = /Android/i.test(req.get('user-agent') || ''); // signed in from the vStream app: a way back to it
      res.send(page('YouTube connected', `Signed in as ${youtube.status().channelTitle || 'your channel'}. You can close this tab and return to vStream.`, phone));
    } catch (e) {
      res.status(400).send(page('YouTube sign-in failed', e.message));
    }
  });

  trivia.prefetch();

  return {
    chat,
    youtube,
    tiktok,
    facebook,
    attachEvents(ws, role) {
      clients.set(ws, role === 'studio' ? 'studio' : 'overlay');
      ws.on('close', () => clients.delete(ws));
      ws.on('error', () => {});
      send(ws, { type: 'trivia', state: role === 'studio' ? { ...trivia.studioState(), testPlayers: players.count() } : trivia.publicState() });
      send(ws, firstMsg());
      send(ws, bossMsg());
      if (role === 'studio') {
        send(ws, { type: 'youtube', status: youtube.status() });
        send(ws, { type: 'tiktok', status: tiktok.status() });
        send(ws, { type: 'facebook', status: facebook.status() });
        send(ws, { type: 'bot', state: bot.state() });
        send(ws, cardsMsg());
        send(ws, { type: 'stats', state: stats.state() });
      }
    },
  };
}

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function page(title, message, backToApp = false) {
  const back = backToApp ? `<p><a href="intent://open#Intent;scheme=vstream;package=com.akour.vstream;end" style="display:inline-block;margin-top:8px;padding:14px 22px;border-radius:12px;background:#FFB01F;color:#1C1300;font-weight:700;text-decoration:none">Back to vStream</a></p>` : '';
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>
<main style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:1rem"><h1>${esc(title)}</h1><p>${esc(message)}</p>${back}</main>`;
}
