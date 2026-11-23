import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vss-storage-'));
process.env.VSTREAM_DATA_DIR = dir;
const { readJson, writeJson } = await import('./storage.mjs');

test('many saves of one file at the same moment never mix', async () => {
  const long = { a: 'x'.repeat(5000), extra: { b: 1, c: 2 } };
  const short = { a: 'y' };
  const writes = [];
  for (let i = 0; i < 50; i++) writes.push(writeJson('race.json', i % 2 ? short : long));
  await Promise.all(writes);
  assert.deepEqual(await readJson('race.json', null), short); // last save wins, file intact
  assert.deepEqual((await fs.readdir(dir)).filter((f) => f.endsWith('.tmp')), []);
});

test('a damaged file is kept aside and the fallback is used', async () => {
  await fs.writeFile(path.join(dir, 'bad.json'), '{"a":1}\n  "b": 2 }');
  assert.deepEqual(await readJson('bad.json', { empty: true }), { empty: true });
  assert.ok((await fs.readdir(dir)).some((f) => f.startsWith('bad.json.broken-')));
});

test('a missing file just gives the fallback', async () => {
  assert.deepEqual(await readJson('nope.json', []), []);
});
