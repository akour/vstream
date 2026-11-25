import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VSTREAM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-bot-'));
const { createHostBot } = await import('./host-bot.mjs');
const { createChatHub } = await import('./chat.mjs');
const { spellAnswer, KINDS } = await import('./test-players.mjs');
const { matchAnswer } = await import('./games/answer-match.mjs');

function setup({ canPost = false } = {}) {
  let t = 1_000_000;
  const chat = createChatHub();
  const g = {
    trivia: { phase: 'idle', fullLeaderboard: [] },
    first: { phase: 'idle' },
    boss: { phase: 'idle', boss: null, weak: '', result: null },
    cards: false,
  };
  const games = {
    trivia: { studioState: () => g.trivia },
    first: { state: () => g.first },
    boss: { state: () => g.boss },
    cards: { state: () => ({ running: g.cards }) },
  };
  const posted = [];
  const youtube = { canPost: () => canPost, sendChat: async (x) => { posted.push(x); } };
  const bot = createHostBot({ chat, youtube, games, now: () => t });
  const gameSeen = [];
  const studioSeen = [];
  chat.subscribe((m) => gameSeen.push(m.text));
  chat.subscribe((m) => studioSeen.push(m), { bots: true });
  return { chat, g, bot, posted, gameSeen, studioSeen, advance: (ms) => { t += ms; }, viewer: (text) => chat.publish({ author: 'V', text, source: 'youtube' }) };
}

test('off by default: says nothing', async () => {
  const s = setup();
  s.bot.tick();
  s.g.trivia.phase = 'question';
  s.bot.tick();
  s.viewer('!games');
  assert.equal(s.studioSeen.filter((m) => m.bot).length, 0);
});

test('announces a game start once; games never see its lines', async () => {
  const s = setup();
  await s.bot.updateSettings({ enabled: true });
  s.bot.tick();
  s.g.trivia.phase = 'question';
  s.bot.tick();
  s.bot.tick();
  const lines = s.studioSeen.filter((m) => m.bot).map((m) => m.text);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^🤖 Trivia is starting!/);
  assert.equal(s.gameSeen.length, 0);
});

test('!games answers, but at most once a minute', async () => {
  const s = setup();
  await s.bot.updateSettings({ enabled: true });
  s.advance(60_000);
  s.viewer('!games');
  s.viewer('!games');
  s.advance(20_000);
  s.viewer('!help');
  assert.equal(s.studioSeen.filter((m) => m.bot).length, 1);
  s.advance(50_000);
  s.viewer('!games please');
  assert.equal(s.studioSeen.filter((m) => m.bot).length, 1, 'same line twice in a row is skipped');
});

test('tips only after a quiet stretch, never while chat is busy or a round is open', async () => {
  const s = setup();
  await s.bot.updateSettings({ enabled: true, quietSeconds: 180, tipEverySeconds: 300 });
  s.bot.tick();
  const count = () => s.studioSeen.filter((m) => m.bot).length;
  s.advance(170_000); s.bot.tick();
  assert.equal(count(), 0, 'not quiet long enough');
  s.advance(140_000); s.bot.tick();
  assert.equal(count(), 1, 'quiet: one tip');
  s.advance(60_000); s.bot.tick();
  assert.equal(count(), 1, 'tips are rare');
  s.g.boss.phase = 'fight'; s.bot.tick(); // (no boss object: no announcement)
  s.advance(600_000); s.bot.tick();
  assert.equal(count(), 1, 'no tips during a fight');
  s.g.boss.phase = 'idle'; s.bot.tick();
  for (let i = 0; i < 6; i++) s.viewer(`hi ${i}`);
  s.advance(200_000);
  s.bot.tick();
  assert.equal(count(), 2, 'quiet again after the burst');
});

test('on YouTube: posts there, and its echo is marked as the bot', async () => {
  const s = setup({ canPost: true });
  await s.bot.updateSettings({ enabled: true });
  s.bot.tick();
  s.g.boss = { phase: 'fight', boss: { name: 'Ember Wyrm', emoji: '🐉' }, weak: 'FIRE', result: null };
  s.bot.tick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.posted.length, 1);
  assert.match(s.posted[0], /Type FIRE for 3× damage/);
  assert.equal(s.studioSeen.filter((m) => m.bot).length, 0, 'not shown until the echo comes back');
  s.chat.publish({ id: 'yt-1', author: 'Me', role: 'host', text: s.posted[0], source: 'youtube' });
  assert.equal(s.studioSeen.at(-1).bot, true);
  assert.equal(s.gameSeen.length, 0, 'the boss is not attacked by the bot');
  s.chat.publish({ id: 'yt-2', author: 'Me', role: 'host', text: s.posted[0], source: 'youtube' });
  assert.equal(s.gameSeen.length, 1, 'the same text later from you is a real message');
});

test('test viewers spell answers the games understand', () => {
  const answers = ['Madeira', 'Lisbon', 'Porto', 'Faro'];
  let ok = 0;
  let n = 0;
  for (const kind of Object.keys(KINDS)) {
    for (let i = 0; i < 200; i++) {
      const idx = i % 4;
      const text = spellAnswer(idx, answers, kind);
      n++;
      if (matchAnswer(text, answers)?.choice === idx) ok++;
    }
  }
  assert.ok(ok / n > 0.97, `${ok}/${n} understood`);
});
