import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import express from 'express';
import { WebSocketServer } from 'ws';
import { ROOT, UPLOAD_DIR, ensureDirs, readJson, writeJson } from './storage.mjs';
import { loadSettings, publicSettings, updateSettings } from './settings.mjs';
import { createIngest } from './ingest.mjs';
import { createPluginHost } from './plugins.mjs';
import { mountGames } from './games/routes.mjs';
import { MEDIA_DIR, createMediaHost } from './media.mjs';
import { versionStatus } from './version.mjs';
import { cleanUpData } from './cleanup.mjs';
import { createEngineHost } from './engine-host.mjs';

const DEV = process.argv.includes('--dev');

/**
 * Requests must come from vStream's own page: opened here (http://127.0.0.1:PORT) or
 * from another computer through `tailscale serve` (https://<machine>.<tailnet>.ts.net,
 * which the Deck installer lists in VSTREAM_ORIGINS). Any other website is refused.
 */
const EXTRA_ORIGINS = (process.env.VSTREAM_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
function sameOrigin(req) {
  const origin = req.headers.origin || '';
  if (!origin) return false;
  if (EXTRA_ORIGINS.includes(origin)) return true;
  let host;
  try { host = new URL(origin).host; } catch { return false; }
  const hosts = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).flatMap((h) => String(h).split(','));
  return hosts.some((h) => h.trim() === host);
}
const HOST = '127.0.0.1'; // local only: never exposed to the network
const PORT = Number(process.env.PORT) || 4400;

await ensureDirs();
await cleanUpData().catch((e) => console.error('[cleanup]', e.message));
const app = express();
const server = http.createServer(app);
let games; // set below; the output needs YouTube for its address and broadcast
const ingest = createIngest({
  // Destination address + key, server-side only. Called again for every FFmpeg (re)start.
  resolveTarget: async (destination) => {
    if (destination === 'youtube') {
      const t = await games.youtube.ingestTarget();
      return { target: `${t.rtmpUrl}/${t.streamKey}`, redact: t.streamKey };
    }
    const s = await loadSettings();
    if (!s.streamKey) throw new Error('Add your stream key in Stream settings first.');
    return { target: `${s.rtmpUrl}/${s.streamKey}`, redact: s.streamKey };
  },
  hooks: {
    onLive: (meta, destination) => destination === 'youtube' && games.youtube.goLive(meta),
    onUserStop: (_meta, destination) => destination === 'youtube' && games.youtube.endBroadcast(),
  },
});
const plugins = createPluginHost({ baseUrl: `http://${HOST}:${PORT}` });
const engine = createEngineHost({
  baseUrl: `http://${HOST}:${PORT}`,
  // "End stream" from a window goes through the engine. If the engine is stuck and the stream
  // is still running 10 s later, end it here so it can always be stopped.
  onStopRequested: () => {
    const started = ingest.status().startedAt;
    setTimeout(() => {
      if (ingest.active() && ingest.status().startedAt === started) {
        console.error('[engine] did not end the stream in time: ending it directly');
        ingest.stop('user');
      }
    }, 10_000).unref();
  },
});
const media = createMediaHost();

const IMAGE_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg' };
const VIDEO_TYPES = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov' };
const UPLOAD_TYPES = { ...IMAGE_TYPES, ...VIDEO_TYPES };

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => res.status(400).json({ error: e.message }));

// Only this studio may change things: reject writes coming from other websites' pages.
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin && !sameOrigin(req)) return res.status(403).json({ error: 'Forbidden origin.' });
  next();
});

app.get('/api/project', wrap(async (_req, res) => res.json(await readJson('project.json', null))));
app.put('/api/project', express.json({ limit: '5mb' }), wrap(async (req, res) => {
  if (!req.body || !Array.isArray(req.body.scenes)) throw new Error('Invalid project.');
  await writeJson('project.json', req.body);
  res.json({ ok: true });
}));

app.get('/api/version', (_req, res) => res.json(versionStatus()));
app.get('/api/settings', wrap(async (_req, res) => res.json(publicSettings(await loadSettings()))));
app.put('/api/settings', express.json(), wrap(async (req, res) => {
  const patch = req.body || {};
  const before = await loadSettings();
  const switching = patch.engine !== undefined && patch.engine !== before.engine;
  if (switching && ingest.active()) throw new Error('End the stream first, then switch where it runs.');
  const next = await updateSettings(patch);
  if (switching) await engine.setWanted(next.engine !== 'window');
  res.json(publicSettings(next));
}));

app.get('/api/stream/status', (_req, res) => res.json(ingest.status()));
/** End stream (used when the studio window isn't connected to the output, e.g. while rejoining). */
app.post('/api/stream/stop', (_req, res) => { ingest.stop('user'); res.json({ ok: true }); });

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

// Media sources: studio heartbeats keep each layer's stream running.
app.post('/api/media/ensure', express.json(), wrap(async (req, res) => res.json(media.ensure(String(req.body?.id || ''), req.body?.url))));
app.post('/api/media/:id/restart', (req, res) => { media.restart(req.params.id); res.json({ ok: true }); });
app.delete('/api/media/:id', (req, res) => { media.release(req.params.id); res.json({ ok: true }); });
app.use('/media', express.static(MEDIA_DIR, { fallthrough: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-store') }));
// A playlist that isn't there yet (a media layer still starting, e.g. right after a restart) is a
// normal 404 the player retries, not an error worth logging.
app.use('/media', (err, _req, res, next) => (err.status === 404 ? res.status(404).end() : next(err)));

// Studio pipeline timing reports (latest per studio tab is enough).
let diag = null;
app.post('/api/diag', express.json(), (req, res) => { diag = { at: new Date().toISOString(), ...req.body }; res.json({ ok: true }); });
app.get('/api/diag', (_req, res) => res.json({ studio: diag, output: ingest.status(), plugins: plugins.stats() }));

app.get('/api/engine', (_req, res) => res.json(engine.status()));
app.get('/api/plugins/stats', (_req, res) => res.json(plugins.stats()));

games = await mountGames(app, { wrap, baseUrl: `http://${HOST}:${PORT}`, ingest });
// Ending the broadcast on YouTube ends the stream here too.
games.youtube.onBroadcastEnded(() => ingest.stop('external'));
// A stream that was running when the backend stopped (crash, update) carries on;
// after a reboot/power-off it's over, so its broadcast is ended.
{
  const r = await ingest.restore(loadSettings).catch((e) => (console.error('[output] restore failed', e), null));
  if (r?.rec.destination === 'youtube') {
    if (r.result === 'resumed') games.youtube.adoptBroadcast();
    else games.youtube.endBroadcast({ orphan: true });
  }
}

// Program output: browser → WebSocket → FFmpeg → RTMP/file.
const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (!['/ws/ingest', '/ws/plugin', '/ws/events', '/ws/control'].includes(url.pathname)) return; // others (e.g. Vite HMR) are handled elsewhere
  const origin = req.headers.origin || '';
  if (!sameOrigin(req)) { // block other websites from driving the studio
    socket.destroy();
    return;
  }
  if (url.pathname === '/ws/events') {
    wss.handleUpgrade(req, socket, head, (ws) => games.attachEvents(ws, url.searchParams.get('role')));
    return;
  }
  if (url.pathname === '/ws/control') {
    wss.handleUpgrade(req, socket, head, (ws) => engine.attach(ws, url.searchParams.get('role'), url.searchParams.get('token')));
    return;
  }
  if (url.pathname === '/ws/plugin') {
    wss.handleUpgrade(req, socket, head, (ws) => plugins.attach(ws, url.searchParams.get('id') || ''));
    return;
  }
  // Studio output. resume=1: rejoin the running stream (after a reload) and never start one.
  if (url.searchParams.get('resume') === '1' || ingest.active()) {
    wss.handleUpgrade(req, socket, head, (ws) => ingest.attach(ws, { start: false }));
    return;
  }
  const settings = await loadSettings();
  const destination = settings.destination;
  try { // fail fast on a missing key / sign-in instead of retrying forever
    if (destination !== 'file') await ingest.resolveTargetOnce(destination);
  } catch (e) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: 'error', message: e.message }));
      ws.close();
    });
    return;
  }
  const meta = destination === 'youtube' ? { title: settings.youtubeTitle, privacy: settings.youtubePrivacy } : {};
  wss.handleUpgrade(req, socket, head, (ws) => ingest.attach(ws, { start: true, destination, settings, meta }));
});

// Keep the stream going through unexpected errors in any one part of the backend.
process.on('uncaughtException', (e) => console.error('[vStream] uncaught error (kept running):', e));
process.on('unhandledRejection', (e) => console.error('[vStream] unhandled rejection (kept running):', e));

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
  process.on(sig, async () => {
    await engine.shutdown().catch(() => {});
    await plugins.shutdown().catch(() => {});
    await media.shutdown().catch(() => {});
    process.exit(0);
  });
}

server.listen(PORT, HOST, () => {
  console.log(`vStream → http://${HOST}:${PORT}${DEV ? ' (dev)' : ''}`);
  // The engine loads the studio page from this server, so start it once we listen.
  loadSettings().then((s) => engine.setWanted(s.engine !== 'window'));
});
