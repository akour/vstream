import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isEngineHttp, isEngineWs, isStudioHttp, isStudioWs } from './split.mjs';

test('stream paths belong to the engine service', () => {
  for (const p of ['/api/stream/status', '/api/stream/stop', '/api/media/ensure', '/api/media/abc/restart', '/media/abc/index.m3u8', '/api/diag', '/api/engine', '/api/plugins/stats']) {
    assert.ok(isEngineHttp(p), p);
    assert.ok(!isStudioHttp(p), p);
  }
  for (const p of ['/ws/ingest', '/ws/plugin', '/ws/control']) assert.ok(isEngineWs(p), p);
});

test('brain paths belong to the studio service', () => {
  for (const p of ['/api/project', '/api/settings', '/api/version', '/api/games/trivia', '/api/chat/recent', '/api/avatar', '/api/youtube/status', '/api/plugins', '/api/uploads', '/oauth/youtube/callback']) {
    assert.ok(isStudioHttp(p), p);
    assert.ok(!isEngineHttp(p), p);
  }
  assert.ok(isStudioWs('/ws/events'));
  assert.ok(!isEngineWs('/ws/events'));
});

test('pages and static files are served where they are', () => {
  for (const p of ['/', '/index.html', '/assets/index.js', '/plugins/ticker/', '/uploads/a.png']) {
    assert.ok(!isEngineHttp(p) && !isStudioHttp(p), p);
  }
});
