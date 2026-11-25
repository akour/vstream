import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchAnswer } from './answer-match.mjs';

const ronaldo = ['Terceira', 'Madeira', 'Santa Maria', 'Porto Santo'];
const ocean = ['Pacific Ocean', 'Atlantic Ocean', 'Indian Ocean', 'Arctic Ocean'];
const painter = ['Leonardo da Vinci', 'Michelangelo', 'Raphael', 'Vincent van Gogh'];
const minutes = ['1240', '1440', '1340', '1540'];
const nintendo = ['Snipperclips', 'Voez', 'Just Dance 2017', 'Fast RMX'];
const pick = (t, o) => matchAnswer(t, o)?.choice ?? null;

test('letters in the ways people type them', () => {
  for (const t of ['B', 'b', ' b ', 'b)', 'B.', '!b', 'b!!!', 'answer b', 'Answer: B', "it's b", 'its B', 'option b', 'i think b', 'my answer is b', 'B 🙏']) {
    assert.equal(pick(t, ronaldo), 1, t);
  }
  assert.equal(pick('d', ronaldo), 3);
});

test('the answer text, any case/punctuation/accents, small typos', () => {
  assert.equal(pick('madeira', ronaldo), 1);
  assert.equal(pick('MADEIRA!!', ronaldo), 1);
  assert.equal(pick('Madéira', ronaldo), 1);
  assert.equal(pick('madiera', ronaldo), 1);
  assert.equal(pick('maderia', ronaldo), 1);
  assert.equal(pick('santa maria', ronaldo), 2);
  assert.equal(pick('porto santo', ronaldo), 3);
  assert.equal(pick('michaelangelo', painter), 1);
  assert.equal(pick('van gogh', painter), 3);
  assert.equal(pick('1440', minutes), 1);
  assert.equal(pick('just dance', nintendo), 2);
  assert.equal(pick('fast rmx', nintendo), 3);
  assert.equal(pick('i think its madeira', ronaldo), 1);
});

test('part of the answer, only when it points to one option', () => {
  assert.equal(pick('pacific', ocean), 0);
  assert.equal(pick('indian', ocean), 2);
  assert.equal(pick('da vinci', painter), 0);
  assert.equal(pick('leonardo', painter), 0);
  assert.equal(pick('ocean', ocean), null, 'shared word is ambiguous');
  assert.equal(pick('santa', ronaldo), null, '"santa" is in two options');
});

test('letter + text', () => {
  assert.equal(matchAnswer('B Madeira', ronaldo)?.how, 'letter+text');
  assert.equal(pick('b - madeira', ronaldo), 1);
  assert.equal(pick('B) madeira', ronaldo), 1);
  assert.equal(pick('C santa maria', ronaldo), 2);
  assert.equal(pick('a madeira', ronaldo), 1, 'text wins: "a" is often the article');
  assert.equal(pick('b for sure', ronaldo), 1);
  assert.equal(pick('c easy', ronaldo), 2);
});

test('numbers must match exactly', () => {
  assert.equal(pick('1340', minutes), 2);
  assert.equal(pick('1441', minutes), null);
});

test('chatter is not an answer', () => {
  for (const t of ['hi everyone', 'this is hard', 'lol', 'what?', 'hello from jordan', 'first!', 'gg', 'nice stream bro keep it up', 'who else is here from tiktok', '']) {
    assert.equal(pick(t, ronaldo), null, t);
  }
});

test('a letter repeated for emphasis', () => {
  const opts = ['Madeira', 'Lisbon', 'Porto', 'Faro'];
  assert.equal(matchAnswer('bbb', opts)?.choice, 1);
  assert.equal(matchAnswer('DDDD!', opts)?.choice, 3);
  assert.equal(matchAnswer('aab', opts), null);
});
