import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VSTREAM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-fb-'));
const { createFacebook, toChatMessage, validOrigin, validAppId, validAppSecret } = await import('./facebook.mjs');
const { createChatHub } = await import('./chat.mjs');
const { createHostBot } = await import('./host-bot.mjs');

const SECRET = 'a'.repeat(32);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A tiny fake Graph API. */
function fakeGraph() {
  const g = { live: false, comments: [], posted: [], calls: [], tokenBad: false };
  g.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const q = opts.body ? new URLSearchParams(opts.body) : u.searchParams;
    const p = u.pathname.replace(/^\/v[\d.]+\//, '');
    g.calls.push(`${opts.method || 'GET'} ${p}`);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (g.tokenBad && q.get('access_token')) return { ok: false, status: 400, json: async () => ({ error: { message: 'Session expired', code: 190 } }) };
    if (p === 'oauth/access_token') return ok({ access_token: q.get('code') ? 'short' : 'long' });
    if (p === 'me/accounts') return ok({ data: [{ id: '55', name: 'Kim Plays', access_token: 'page-token' }] });
    if (p === '55/live_videos') return ok({ data: g.live ? [{ id: 'lv1', status: 'LIVE', live_views: 12, video: { id: 'v1' } }] : [{ id: 'old', status: 'VOD' }] });
    if (p === 'lv1') return ok({ status: g.live ? 'LIVE' : 'VOD', live_views: 13 });
    if (p === 'v1/comments' && opts.method === 'POST') { g.posted.push(q.get('message')); return ok({ id: 'new' }); }
    if (p === 'v1/comments') {
      assert.ok(q.get('appsecret_proof'), 'calls are signed with the app secret');
      return ok({ data: g.comments.slice().reverse() });
    }
    return { ok: false, status: 404, json: async () => ({ error: { message: `no ${p}`, code: 100 } }) };
  };
  return g;
}

test('checks: app id, secret, studio address', () => {
  assert.ok(validAppId('1234567890123'));
  assert.ok(!validAppId('abc'));
  assert.ok(validAppSecret(SECRET));
  assert.ok(!validAppSecret('short'));
  assert.ok(validOrigin('https://steamdeck.taila59dda.ts.net'));
  assert.ok(validOrigin('http://localhost:4310'));
  assert.ok(!validOrigin('http://evil.example'));
  assert.ok(!validOrigin('https://x.example/path'));
  assert.ok(!validOrigin('javascript:alert(1)'));
});

test('a comment becomes a chat message; hidden names count as separate viewers', () => {
  const t = Math.floor(Date.now() / 1000);
  assert.deepEqual(toChatMessage({ id: 'c1', message: ' B ', created_time: t, from: { id: '9', name: 'Ana' } }, '55'),
    { id: 'fb-c1', author: 'Ana', authorId: 'fb-9', role: '', text: 'B', at: t * 1000, source: 'facebook' });
  assert.equal(toChatMessage({ id: 'c2', message: 'hi', from: { id: '55', name: 'Kim Plays' } }, '55').role, 'host');
  const anon = toChatMessage({ id: 'c3', message: 'A' }, '55');
  assert.equal(anon.author, 'Facebook viewer');
  assert.equal(anon.authorId, 'fb-c-c3');
  assert.equal(toChatMessage({ id: 'c4', message: '  ' }, '55'), null);
});

test('connect, wait for the live video, read comments, post as the Page, stop', async () => {
  const g = fakeGraph();
  const hub = createChatHub();
  const seen = [];
  hub.subscribe((m) => seen.push(`${m.author}: ${m.text}`));
  const fb = await createFacebook({ chat: hub, fetch: g.fetch });
  assert.throws(() => fb.authUrl('https://studio.example'), /Meta app/);
  await assert.rejects(fb.setCredentials({ appId: '123456789', appSecret: 'nope' }), /App secret/);
  await fb.setCredentials({ appId: '123456789', appSecret: SECRET });
  assert.throws(() => fb.authUrl('http://evil.example'), /https/);
  const url = new URL(fb.authUrl('https://studio.example'));
  assert.equal(url.searchParams.get('redirect_uri'), 'https://studio.example/oauth/facebook/callback');
  assert.match(url.searchParams.get('scope'), /pages_read_user_content/);
  await assert.rejects(fb.finishAuth({ code: 'x', state: 'forged' }), /expired/);
  await fb.finishAuth({ code: 'x', state: url.searchParams.get('state') });
  const s = fb.status();
  assert.equal(s.connected, true);
  assert.equal(s.pageName, 'Kim Plays');
  assert.ok(!JSON.stringify(s).includes('page-token'), 'tokens never leave the server');
  assert.ok(!JSON.stringify(s).includes(SECRET));

  // Old comments from before reading started are skipped.
  g.comments.push({ id: 'old1', message: 'from yesterday', created_time: Math.floor(Date.now() / 1000) - 3600, from: { id: '1', name: 'Old' } });
  fb.startChat();
  await sleep(20);
  assert.equal(fb.status().chat.state, 'waiting');
  assert.equal(fb.canPost(), false);
  fb.stopChat();
  g.live = true;
  fb.startChat();
  await sleep(20);
  assert.equal(fb.status().chat.state, 'live');
  assert.equal(fb.status().chat.viewers, 12);
  const now = Math.floor(Date.now() / 1000);
  g.comments.push({ id: 'c1', message: 'A', created_time: now, from: { id: '9', name: 'Ana' } });
  g.comments.push({ id: 'c2', message: 'b', created_time: now, from: { id: '8', name: 'Bo' } });
  await sleep(2200);
  assert.deepEqual(seen, ['Ana: A', 'Bo: b']);
  assert.equal(fb.canPost(), true);
  await fb.sendChat('🤖 hello');
  assert.deepEqual(g.posted, ['🤖 hello']);
  fb.stopChat();
  const n = g.calls.length;
  await sleep(2200);
  assert.equal(g.calls.length, n, 'no more calls after stop');
  assert.equal(fb.status().chat.state, 'off');
});

test('an expired token stops reading and asks to connect again', async () => {
  const g = fakeGraph();
  const fb = await createFacebook({ chat: createChatHub(), fetch: g.fetch });
  await fb.setCredentials({ appId: '123456789', appSecret: SECRET });
  const url = new URL(fb.authUrl('https://studio.example'));
  await fb.finishAuth({ code: 'x', state: url.searchParams.get('state') });
  g.tokenBad = true;
  fb.startChat();
  await sleep(20);
  const s = fb.status();
  assert.equal(s.chat.state, 'error');
  assert.equal(s.needsReauth, true);
  assert.equal(fb.wanted(), false);
});

test('host bot posts to Facebook when that is where you are live', async () => {
  const hub = createChatHub();
  const posted = [];
  const facebook = { canPost: () => true, sendChat: async (x) => { posted.push(x); } };
  const youtube = { canPost: () => false, sendChat: async () => { throw new Error('not live'); } };
  const g = { trivia: { phase: 'idle' }, first: { phase: 'idle' }, boss: { phase: 'idle' }, cards: false };
  const games = { trivia: { studioState: () => g.trivia }, first: { state: () => g.first }, boss: { state: () => g.boss }, cards: { state: () => ({ running: g.cards }) } };
  const bot = createHostBot({ chat: hub, youtube, facebook, games });
  await bot.updateSettings({ enabled: true });
  bot.tick();
  g.trivia = { phase: 'question' };
  bot.tick();
  await sleep(5);
  assert.equal(posted.length, 1);
  assert.match(posted[0], /Trivia is starting/);
  assert.equal(bot.state().postsTo, 'facebook');
});
