import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Keep the fight's saved scores out of the real data folder.
process.env.VSTREAM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-boss-'));
const { bossHp, createBoss, DEFAULT_SETTINGS, hitsWeakSpot, rollDamage } = await import('./boss.mjs');

test('the weak spot word counts as a word, in any case', () => {
  for (const t of ['fire', 'FIRE!', 'more fire 🔥', 'Fire fire']) assert.ok(hitsWeakSpot(t, 'FIRE'), t);
  for (const t of ['firewall', 'campfire', 'hi', '']) assert.ok(!hitsWeakSpot(t, 'FIRE'), t);
});

test('damage stays in range; the weak spot triples it', () => {
  for (let i = 0; i < 2000; i++) {
    const { dmg, crit } = rollDamage(false);
    assert.ok(dmg >= 8 && dmg <= (crit ? 40 : 16), String(dmg));
  }
  const seq = [0.5, 0.9]; // 12 damage, no crit
  assert.equal(rollDamage(true, () => seq.shift()).dmg, 36);
});

test('bigger chats and later levels get tougher bosses', () => {
  const s = { ...DEFAULT_SETTINGS };
  assert.ok(bossHp(0, 1, s) >= 300);
  assert.ok(bossHp(20, 1, s) > bossHp(5, 1, s));
  assert.ok(bossHp(10, 5, s) > bossHp(10, 1, s));
  assert.ok(bossHp(10, 1, { ...s, difficulty: 'hard' }) > bossHp(10, 1, { ...s, difficulty: 'easy' }));
});

test('chat beats a boss: points, last hit and MVP', async () => {
  let t = 1_000_000;
  const subs = [];
  const chat = { subscribe: (fn) => subs.push(fn) };
  const say = (author, text) => subs.forEach((fn) => fn({ author, authorId: author, text, at: t }));
  const boss = await createBoss({ chat, now: () => t });
  boss.updateSettings({ introSeconds: 2 });
  boss.start();
  assert.equal(boss.state().phase, 'intro');
  boss.next(); // skip the intro
  assert.equal(boss.state().phase, 'fight');
  const max = boss.state().maxHp;
  say('Ana', 'hi'); say('Ana', 'spam'); // the second one is too soon
  assert.equal(boss.state().hits.length, 1);
  for (let i = 0; boss.state().phase === 'fight' && i < 5000; i++) {
    t += 1300;
    say(i % 2 ? 'Ana' : 'Bo', i % 3 ? 'attack' : boss.weakWord());
  }
  const s = boss.state();
  assert.equal(s.phase, 'defeated');
  assert.equal(s.hp, 0);
  assert.ok(s.result.won && s.result.lastHit && s.result.mvp);
  assert.equal(s.result.dealt, max);
  const pts = s.leaderboard.reduce((n, r) => n + r.points, 0);
  assert.equal(pts, max + 150 + 100); // every point of damage, plus the last hit and MVP bonuses
  boss.stop();
});
