import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import express from 'express';
import { WebSocketServer } from 'ws';
import { ROOT, UPLOAD_DIR, ensureDirs, readJson, writeJson } from './storage.mjs';
import { loadSettings, publicSettings, updateSettings } from './settings.mjs';
import { mountGames } from './games/routes.mjs';
import { readVersion, versionStatus } from './version.mjs';
import { cleanUpData } from './cleanup.mjs';
import { createEngineLink } from './engine-link.mjs';
import { proxyHttp, proxyUpgrade } from './proxy.mjs';
import { ENGINE_PORT, HOST, STUDIO_PORT, checkToken, internalToken, isEngineHttp, isEngineWs, sameOrigin } from './split.mjs';

/**
 * The vStream studio service: the studio page, scenes, settings, YouTube, chat, games
 * and stats. The stream itself is made by the engine service (engine-main.mjs); this
 * one can restart or update at any time without touching a running stream.
 *
 * VSTREAM_SPAWN_ENGINE=1 (and --dev) start the engine as a child process; installed,
 * the engine runs as its own systemd service (vstream-engine).
 */

const DEV = process.argv.includes('--dev');
const PORT = STUDIO_PORT;

await ensureDirs();
await cleanUpData().catch((e) => console.error('[cleanup]', e.message));
const token = await internalToken();

// The code on disk (a newer engine waits for the stream to end), checked once a minute.
let diskVersion = readVersion();
setInterval(() => { diskVersion = readVersion(); }, Number(process.env.VSTREAM_VERSION_CHECK_MS) || 60_000).unref();

let games; // set below
const engine = createEngineLink({
  token,
  spawnChild: DEV || process.env.VSTREAM_SPAWN_ENGINE === '1',
  devFlag: DEV,
  codeVersion: () => diskVersion,
  onChange: () => games?.onOutputChange?.(),
});

const app = express();
const server = http.createServer(app);

const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg' };
const VIDEO_TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };
const UPLOAD_TYPES = { ...IMAGE_TYPES, ...VIDEO_TYPES };

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => res.status(400).json({ error: e.message }));

// ---- private API for the engine service (YouTube lives here) ----
const internal = express.Router();
internal.use((req, res, next) => (checkToken(req.headers['x-vstream-token'], token) ? next() : res.status(403).json({ error: 'Forbidden.' })));
internal.use(express.json());
internal.post('/target', wrap(async (_req, res) => {
  const t = await games.youtube.ingestTarget();
  res.json({ target: `${t.rtmpUrl}/${t.streamKey}`, redact: t.streamKey });
}));
internal.post('/live', wrap(async (req, res) => {
  if (req.body?.destination === 'tiktok') { if (games.tiktok.status().user) games.tiktok.startChat(); }
  else if (req.body?.destination === 'facebook') { if (games.facebook.status().connected) games.facebook.startChat(); }
  else await games.youtube.goLive(req.body?.meta || {});
  res.json({ ok: true });
}));
internal.post('/user-stop', wrap(async (req, res) => {
  if (req.body?.destination === 'tiktok') games.tiktok.stopChat();
  else if (req.body?.destination === 'facebook') games.facebook.stopChat();
  else await games.youtube.endBroadcast();
  res.json({ ok: true });
}));
internal.post('/restored', wrap(async (req, res) => {
  if (req.body?.result === 'resumed') games.youtube.adoptBroadcast();
  else games.youtube.endBroadcast({ orphan: true });
  res.json({ ok: true });
}));
app.use('/internal', internal);

// Only this studio may change things: reject writes coming from other websites' pages.
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && !sameOrigin(req)) return res.status(403).json({ error: 'Forbidden origin.' });
  next();
});

// The stream's paths (output, media layers, engine status…) are answered by the engine service.
const toEngine = proxyHttp(HOST, ENGINE_PORT, { onDown: 'The vStream engine is not running. It restarts by itself; try again in a moment.' });
app.use((req, res, next) => (isEngineHttp(req.path) ? toEngine(req, res) : next()));

app.get('/api/project', wrap(async (_req, res) => res.json(await readJson('project.json', null))));
app.put('/api/project', express.json({ limit: '5mb' }), wrap(async (req, res) => {
  if (!req.body || !Array.isArray(req.body.scenes)) throw new Error('Invalid project.');
  await writeJson('project.json', req.body);
  res.json({ ok: true });
}));

app.get('/api/version', (_req, res) => {
  const v = versionStatus();
  const e = engine.version();
  // A newer engine waits until no stream runs (it is restarted onto it automatically).
  res.json({ ...v, engine: e, engineUpdateWaiting: Boolean(e?.commit && v.onDisk.commit && e.commit !== v.onDisk.commit) });
});
app.get('/api/settings', wrap(async (_req, res) => res.json(publicSettings(await loadSettings()))));
app.put('/api/settings', express.json(), wrap(async (req, res) => {
  const patch = req.body || {};
  const before = await loadSettings();
  const switching = patch.engine !== undefined && patch.engine !== before.engine;
  if (switching && engine.active()) throw new Error('End the stream first, then switch where it runs.');
  const next = await updateSettings(patch);
  if (switching) await engine.setWanted(next.engine !== 'window').catch((e) => console.error('[studio] could not switch the engine:', e.message));
  res.json(publicSettings(next));
}));

app.put('/api/uploads', express.raw({ type: Object.keys(UPLOAD_TYPES), limit: '1gb' }), wrap(async (req, res) => {
  const ext = UPLOAD_TYPES[req.headers['content-type']];
  if (!ext || !Buffer.isBuffer(req.body) || !req.body.length) throw new Error('Upload an image (PNG, JPEG, GIF, WebP, SVG) or a video (MP4, WebM, MOV).');
  const name = crypto.randomBytes(12).toString('hex') + ext;
  await fs.writeFile(path.join(UPLOAD_DIR, name), req.body);
  res.json({ url: `/uploads/${name}` });
}));
app.use('/uploads', express.static(UPLOAD_DIR, { fallthrough: false }));

// Built-in plugins: plugins/<id>/index.html + plugin.json, served at /plugins/<id>/
const PLUGIN_DIR = path.join(ROOT, 'plugins');
app.get('/api/plugins', wrap(async (_req, res) => {
  const list = [];
  for (const id of await fs.readdir(PLUGIN_DIR).catch(() => [])) {
    try {
      const manifest = JSON.parse(await fs.readFile(path.join(PLUGIN_DIR, id, 'plugin.json'), 'utf8'));
      list.push({ id, url: `/plugins/${id}/`, ...manifest });
    } catch { /* not a plugin folder */ }
  }
  res.json(list);
}));
app.use('/plugins', express.static(PLUGIN_DIR, { fallthrough: false }));

games = await mountGames(app, { wrap, baseUrl: `http://${HOST}:${PORT}`, ingest: engine });
// Ending the broadcast on YouTube ends the stream too.
games.youtube.onBroadcastEnded(() => engine.stop('external').catch((e) => console.error('[studio] could not stop the stream:', e.message)));

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws/events' && !isEngineWs(url.pathname)) return; // others (e.g. Vite HMR) are handled elsewhere
  if (!sameOrigin(req)) return socket.destroy(); // block other websites from driving the studio
  if (isEngineWs(url.pathname)) return proxyUpgrade(req, socket, head, HOST, ENGINE_PORT);
  wss.handleUpgrade(req, socket, head, (ws) => games.attachEvents(ws, url.searchParams.get('role')));
});

process.on('uncaughtException', (e) => console.error('[studio] uncaught error (kept running):', e));
process.on('unhandledRejection', (e) => console.error('[studio] unhandled rejection (kept running):', e));

if (DEV) {
  const { createServer } = await import('vite');
  const vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const dist = path.join(ROOT, 'dist');
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    engine.shutdown();
    process.exit(0);
  });
}

server.listen(PORT, HOST, () => console.log(`vStream studio → http://${HOST}:${PORT}${DEV ? ' (dev)' : ''} · engine on port ${ENGINE_PORT}`));
