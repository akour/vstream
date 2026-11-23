import test from 'node:test';
import assert from 'node:assert/strict';
import { firstEmoji } from './paint.mjs';

test('firstEmoji picks the first whole emoji in a chat message', () => {
  assert.equal(firstEmoji('hi 🔥 there'), '🔥');
  assert.equal(firstEmoji('🇧🇷!'), '🇧🇷'); // flag
  assert.equal(firstEmoji('👍🏽 nice'), '👍🏽'); // skin tone
  assert.equal(firstEmoji('a 👨‍👩‍👧 b'), '👨‍👩‍👧'); // joined
  assert.equal(firstEmoji('❤️❤️'), '❤️');
  assert.equal(firstEmoji('no emoji here'), '');
  assert.equal(firstEmoji(':face-blue-smiling:'), ''); // YouTube custom emoji text
});
