import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVote } from './first.mjs';

const q = { a: { name: 'Sharks' }, b: { name: 'Dinosaurs' } };

test('votes: numbers, letters and names', () => {
  for (const t of ['1', 'a', 'A', ' 1 ', '1!', 'sharks', 'SHARKS 🦈', 'definitely sharks']) assert.equal(readVote(t, q), 'a', t);
  for (const t of ['2', 'b', 'B', 'dinosaurs', 'Dinosaurs!!']) assert.equal(readVote(t, q), 'b', t);
});

test('other chat is not a vote', () => {
  for (const t of ['hi', 'lol', '12', 'sharks or dinosaurs?', '', 'abc']) assert.equal(readVote(t, q), null, t);
});
