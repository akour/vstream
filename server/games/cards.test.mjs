import test from 'node:test';
import assert from 'node:assert/strict';
import { RARITIES, WANTS_CARD, makeCard } from './cards.mjs';

test('"card" requests are recognised, ordinary chat is not', () => {
  for (const t of ['card', '!card', 'Card!', ' !CARD ', 'my card', 'new card?']) assert.ok(WANTS_CARD.test(t), t);
  for (const t of ['nice card bro', 'cardio', 'hi', 'discard']) assert.ok(!WANTS_CARD.test(t), t);
});

test('cards get a rarity, title and stats in range', () => {
  let rand = 0;
  const seq = () => (rand = (rand * 9301 + 49297) % 233280) / 233280;
  const counts = {};
  for (let i = 0; i < 20000; i++) {
    const c = makeCard({ no: i, name: 'Ana', authorId: 'a' }, seq);
    counts[c.rarity] = (counts[c.rarity] || 0) + 1;
    const min = RARITIES.find((r) => r.id === c.rarity).min;
    for (const v of Object.values(c.stats)) assert.ok(v >= min && v <= 99);
    assert.ok(c.title);
  }
  assert.ok(counts.common > counts.rare && counts.rare > counts.legendary);
});
