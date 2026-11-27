import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VSTREAM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-tiktok-'));
const { createTiktok, normalizeUser, toChatMessage, validUser } = await import('./tiktok.mjs');
const { createChatHub } = await import('./chat.mjs');
const { rtmpTarget } = await import('./settings.mjs');

test('usernames: @, links and junk', () => {
  assert.equal(normalizeUser(' @Kim.live_1 '), 'Kim.live_1');
  assert.equal(normalizeUser('https://www.tiktok.com/@kim/live'), 'kim');
  assert.ok(validUser('kim_1.x'));
  for (const u of [undefined, '', 'a', 'has space', 'x'.repeat(30), 'bad!']) assert.ok(!validUser(u), u);
});

test('a TikTok comment becomes a chat message with roles and photo', () => {
  const now = Date.now();
  const m = toChatMessage({
    common: { msgId: '77', createTime: String(now - 500) },
    user: { userId: '9', uniqueId: 'kim', nickname: 'Kim 🌸', profilePicture: { url: ['https://p16-sign.tiktokcdn-us.com/a.heic', 'https://p16-sign.tiktokcdn-us.com/a.jpeg'] } },
    comment: ' B ',
    userIdentity: { isModeratorOfAnchor: true },
  });
  assert.deepEqual(m, { id: 'tt-77', author: 'Kim 🌸', authorId: 'tt-9', photo: 'https://p16-sign.tiktokcdn-us.com/a.jpeg', role: 'mod', text: 'B', at: now - 500, source: 'tiktok' });
  assert.equal(toChatMessage({ user: {}, comment: '  ' }), null);
  assert.equal(toChatMessage({ user: { uniqueId: 'x' }, comment: 'hi', userIdentity: { isAnchor: true } }).role, 'host');
  // the hub keeps TikTok pictures
  const hub = createChatHub();
  let got;
  hub.subscribe((x) => { got = x; });
  hub.publish(m);
  assert.equal(got.photo, m.photo);
  assert.equal(got.role, 'mod');
});

test('chat flows to the hub; offline waits; stop disconnects', async () => {
  const hub = createChatHub();
  const seen = [];
  hub.subscribe((m) => seen.push(m.text));
  let live = false;
  const conns = [];
  const fake = async () => {
    const c = new EventEmitter();
    c.disconnected = false;
    c.connect = async () => {
      if (!live) { const e = new Error('The requested user isn\'t online :('); throw Object.assign(e, { constructor: { name: 'UserOfflineError' } }); }
      return { roomId: '123' };
    };
    c.disconnect = async () => { c.disconnected = true; };
    conns.push(c);
    return c;
  };
  const tt = await createTiktok({ chat: hub, connect: fake });
  assert.throws(() => tt.startChat(), /username/);
  await tt.setUser('@kim');
  tt.startChat();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tt.status().chat.state, 'waiting');
  tt.stopChat();
  live = true;
  tt.startChat();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tt.status().chat.state, 'live');
  const c = conns.at(-1);
  c.emit('chat', { common: { msgId: '1' }, user: { uniqueId: 'a' }, comment: 'A' });
  c.emit('roomUser', { viewerCount: 42 });
  assert.deepEqual(seen, ['A']);
  assert.equal(tt.status().chat.viewers, 42);
  tt.stopChat();
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(c.disconnected);
  c.emit('chat', { common: { msgId: '2' }, user: { uniqueId: 'a' }, comment: 'late' });
  assert.deepEqual(seen, ['A']);
  assert.equal(tt.status().chat.state, 'off');
});

test('TikTok stream target needs both server and key', () => {
  assert.throws(() => rtmpTarget({ tiktokUrl: 'rtmp://x/game', tiktokKey: '' }, 'tiktok'), /TikTok/);
  assert.deepEqual(rtmpTarget({ tiktokUrl: 'rtmp://x/game', tiktokKey: 'k1' }, 'tiktok'), { target: 'rtmp://x/game/k1', redact: 'k1' });
  assert.throws(() => rtmpTarget({ facebookUrl: 'rtmps://live-api-s.facebook.com:443/rtmp', facebookKey: '' }, 'facebook'), /Facebook/);
  assert.deepEqual(rtmpTarget({ facebookUrl: 'rtmps://live-api-s.facebook.com:443/rtmp', facebookKey: 'FB-1-0-Ab' }, 'facebook'), { target: 'rtmps://live-api-s.facebook.com:443/rtmp/FB-1-0-Ab', redact: 'FB-1-0-Ab' });
  assert.deepEqual(rtmpTarget({ rtmpUrl: 'rtmp://y/live', streamKey: 'k2' }, 'rtmp'), { target: 'rtmp://y/live/k2', redact: 'k2' });
});
