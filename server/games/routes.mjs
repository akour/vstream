import express from 'express';
import { createChatHub } from '../chat.mjs';
import { createTestPlayers } from '../test-players.mjs';
import { createYoutube } from '../youtube.mjs';
import { createOpenTdb } from './opentdb.mjs';
import { createTrivia } from './trivia.mjs';
import { createPaint } from './paint.mjs';
import { createCards } from './cards.mjs';
import { createStats } from '../stats.mjs';

/**
 * Games + chat: REST controls for the studio and an events socket that pushes
 * live game state to the overlay pages (role=overlay) and the studio (role=studio).
 */
export async function mountGames(app, { wrap, baseUrl, ingest }) {
  const chat = createChatHub();
  const clients = new Map(); // ws -> role
  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));

  let players = null;
  const trivia = await createTrivia({
    chat,
    questions: createOpenTdb(),
    onChange: () => {
      players?.onTriviaChange();
      broadcastTrivia();
    },
  });
  // Paint Clash: the studio draws the arena from 30 Hz frames (studio clients only).
  const paint = await createPaint({
    chat,
    onChange: ({ fullGrid = false } = {}) => {
      players?.onPaintChange();
      broadcastPaint(fullGrid);
    },
    onFrame: (f) => {
      const data = JSON.stringify(f);
      for (const [ws, role] of clients) if (role === 'studio' && ws.readyState === 1 && ws.bufferedAmount < 1e6) ws.send(data);
    },
  });
  function broadcastPaint(fullGrid = false) {
    const msg = { type: 'paint', state: { ...paint.state(), testPlayers: players?.count() ?? 0, fullLeaderboard: paint.fullLeaderboard() } };
    const grid = fullGrid ? { type: 'pg', grid: paint.grid() } : null;
    for (const [ws, role] of clients) {
      if (role !== 'studio') continue;
      send(ws, msg);
      if (grid) send(ws, grid);
    }
  }
  setInterval(() => clients.size && broadcastPaint(), 500).unref(); // live ranking + countdown

  // Fan Cards: state changes only when a card starts/ends or the line changes.
  const cards = await createCards({ chat, onChange: () => { players?.onCardsChange(); broadcastCards(); } });
  const cardsMsg = () => ({ type: 'cards', state: { ...cards.state(), testPlayers: players?.count() ?? 0 } });
  function broadcastCards() {
    const msg = cardsMsg();
    for (const [ws, role] of clients) if (role === 'studio') send(ws, msg);
  }

  players = createTestPlayers({ chat, trivia, paint, cards });

  let youtube = null; // onChange can fire before createYoutube resolves
  youtube = await createYoutube({ chat, baseUrl, onChange: () => youtube && broadcastStudio({ type: 'youtube', status: youtube.status() }) });
  function broadcastStudio(msg) {
    for (const [ws, role] of clients) if (role === 'studio') send(ws, msg);
  }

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
  });

  const json = express.json();
  const r = express.Router();
  r.get('/trivia', (_req, res) => res.json({ ...trivia.studioState(), testPlayers: players.count() }));
  r.get('/trivia/categories', wrap(async (_req, res) => res.json(await trivia.categories())));
  r.post('/trivia/start', (_req, res) => { trivia.start(); res.json({ ok: true }); });
  r.post('/trivia/next', (_req, res) => { trivia.next(); res.json({ ok: true }); });
  r.post('/trivia/stop', (_req, res) => { trivia.stop(); res.json({ ok: true }); });
  r.post('/trivia/reset-scores', (_req, res) => { trivia.resetScores(); res.json({ ok: true }); });
  r.put('/trivia/settings', json, (req, res) => res.json(trivia.updateSettings(req.body || {})));
  r.get('/paint', (_req, res) => res.json(paint.state()));
  r.post('/paint/start', (_req, res) => { paint.start(); res.json({ ok: true }); });
  r.post('/paint/next', (_req, res) => { paint.next(); res.json({ ok: true }); });
  r.post('/paint/stop', (_req, res) => { paint.stop(); res.json({ ok: true }); });
  r.post('/paint/reset-scores', (_req, res) => { paint.resetScores(); res.json({ ok: true }); });
  r.put('/paint/settings', json, (req, res) => res.json(paint.updateSettings(req.body || {})));
  r.post('/cards/start', (_req, res) => { cards.start(); res.json({ ok: true }); });
  r.post('/cards/stop', (_req, res) => { cards.stop(); res.json({ ok: true }); });
  r.post('/cards/reset', (_req, res) => { cards.reset(); res.json({ ok: true }); });
  r.post('/cards/print', json, (req, res) => res.json({ ok: cards.printFor(String(req.body?.name || 'You').slice(0, 60)) }));
  r.put('/cards/settings', json, (req, res) => res.json(cards.updateSettings(req.body || {})));
  r.put('/test-players', json, (req, res) => {
    const n = players.setCount(req.body?.count);
    broadcastTrivia();
    broadcastPaint();
    broadcastCards();
    res.json({ count: n });
  });
  app.use('/api/games', r);

  app.post('/api/chat/test', json, (req, res) => {
    const author = String(req.body?.author || 'You').trim() || 'You';
    chat.publish({ author, authorId: `test-${author}`, text: req.body?.text, photo: req.body?.photo, role: req.body?.role, source: 'test' });
    res.json({ ok: true });
  });
  app.get('/api/chat/recent', (_req, res) => res.json(chat.recent()));

  // Viewers' profile pictures, served from this origin: the studio can't draw
  // images straight from YouTube's servers into the stream (Chrome would mark
  // the canvas cross-origin and refuse to encode it).
  const avatars = new Map(); // url -> { type, body }
  app.get('/api/avatar', wrap(async (req, res) => {
    const u = String(req.query.u || '');
    if (!/^https:\/\/[a-z0-9.-]+\.(?:ggpht|googleusercontent)\.com\//.test(u)) throw new Error('Not a profile picture URL.');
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
  app.use('/api/youtube', yt);
  app.get('/oauth/youtube/callback', async (req, res) => {
    try {
      await youtube.finishAuth(req.query);
      res.send(page('YouTube connected', `Signed in as ${youtube.status().channelTitle || 'your channel'}. You can close this tab and return to vStream.`));
    } catch (e) {
      res.status(400).send(page('YouTube sign-in failed', e.message));
    }
  });

  trivia.prefetch();

  return {
    chat,
    youtube,
    attachEvents(ws, role) {
      clients.set(ws, role === 'studio' ? 'studio' : 'overlay');
      ws.on('close', () => clients.delete(ws));
      ws.on('error', () => {});
      send(ws, { type: 'trivia', state: role === 'studio' ? { ...trivia.studioState(), testPlayers: players.count() } : trivia.publicState() });
      if (role === 'studio') {
        send(ws, { type: 'youtube', status: youtube.status() });
        send(ws, { type: 'paint', state: { ...paint.state(), testPlayers: players.count(), fullLeaderboard: paint.fullLeaderboard() } });
        send(ws, { type: 'pg', grid: paint.grid() });
        send(ws, cardsMsg());
        send(ws, { type: 'stats', state: stats.state() });
      }
    },
  };
}

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function page(title, message) {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>
<main style="font:16px system-ui;max-width:34rem;margin:15vh auto;padding:1rem"><h1>${esc(title)}</h1><p>${esc(message)}</p></main>`;
}
