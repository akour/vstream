import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createEngineHost } from './engine-host.mjs';
import { createIngest } from './ingest.mjs';
import { MEDIA_DIR, createMediaHost } from './media.mjs';
import { createPluginHost } from './plugins.mjs';
import { proxyHttp, proxyUpgrade } from './proxy.mjs';
import { loadSettings, rtmpTarget } from './settings.mjs';
import { ENGINE_PORT, HOST, STUDIO_PORT, checkToken, internalToken, isStudioHttp, isStudioWs, sameOrigin } from './split.mjs';
import { DATA_DIR, ROOT, UPLOAD_DIR, ensureDirs } from './storage.mjs';
import { versionStatus } from './version.mjs';

/**
 * The vStream engine service: everything a running stream depends on. The hidden
 * engine browser (draws, mixes, encodes), the FFmpeg output, plugin pages and media
 * layers. The studio service (scenes, YouTube, chat, games) can restart or update
 * while this keeps streaming; this one is only restarted when nothing is live.
 *
 * It serves its own copy of the studio page build, taken when it starts, so the
 * engine page never changes under a running stream.
 */

const DEV = process.argv.includes('--dev');
const ENGINE_URL = `http://${HOST}:${ENGINE_PORT}`;
const STUDIO_URL = `http://${HOST}:${STUDIO_PORT}`;
const running = versionStatus().running; // this engine's code version, for the studio

await ensureDirs();
const token = await internalToken();

/** The studio's private API (YouTube lives there). Retries while the studio restarts. */
async function studio(pathname, body, { tries = 1 } = {}) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${STUDIO_URL}/internal/${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vstream-token': token },
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout(30_000),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(data.error || `Studio returned ${r.status}.`), { fromStudio: true });
      return data;
    } catch (e) {
      if (e.fromStudio || i + 1 >= tries) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

const ingest = createIngest({
  // Destination address + key, server-side only. Called again for every FFmpeg (re)start.
  resolveTarget: async (destination) => {
    if (destination === 'youtube') return studio('target', { destination }, { tries: 3 });
    return rtmpTarget(await loadSettings(), destination);
  },
  hooks: {
    // YouTube: create/end the broadcast. TikTok: start/stop reading the LIVE chat.
    onLive: (meta, destination) => ['youtube', 'tiktok', 'facebook'].includes(destination) && studio('live', { meta, destination }, { tries: 20 }).catch((e) => console.error('[engine] could not tell the studio we are live:', e.message)),
    onUserStop: (_meta, destination) => ['youtube', 'tiktok', 'facebook'].includes(destination) && studio('user-stop', { destination }, { tries: 20 }).catch((e) => console.error('[engine] could not tell the studio the stream ended:', e.message)),
  },
});
const plugins = createPluginHost({ baseUrl: ENGINE_URL });
const engine = createEngineHost({
  // In development the page comes from the studio's Vite server; normally from this service's own build copy.
  baseUrl: DEV ? STUDIO_URL : ENGINE_URL,
  // "End stream" from a window goes through the engine page. If it is stuck and the stream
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

// This engine's own copy of the page build, fixed for as long as it runs.
const BUILD = path.join(DATA_DIR, 'engine-build');
if (!DEV) {
  // An update may be rebuilding dist/ right now: wait (up to a minute) for a complete build.
  const dist = path.join(ROOT, 'dist');
  for (let i = 0; i < 30 && !(await fs.stat(path.join(dist, 'index.html')).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 2000));
  await fs.rm(BUILD, { recursive: true, force: true });
  await fs.cp(dist, BUILD, { recursive: true });
}

const app = express();
const server = http.createServer(app);
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => res.status(400).json({ error: e.message }));

// ---- private API for the studio service ----
const internal = express.Router();
internal.use((req, res, next) => (checkToken(req.headers['x-vstream-token'], token) ? next() : res.status(403).json({ error: 'Forbidden.' })));
internal.get('/status', (_req, res) => res.json({ output: ingest.status(), active: ingest.active(), engine: engine.status(), version: running, pid: process.pid }));
internal.post('/stop', express.json(), (req, res) => { ingest.stop(String(req.body?.reason || 'user')); res.json({ ok: true }); });
internal.post('/engine', express.json(), wrap(async (req, res) => { await engine.setWanted(!!req.body?.wanted); res.json(engine.status()); }));
app.use('/internal', internal);

// ---- pages' requests ----
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.headers.origin && !sameOrigin(req)) return res.status(403).json({ error: 'Forbidden origin.' });
  next();
});
// The brain's paths (scenes, settings, games, avatars…) are answered by the studio service.
const toStudio = proxyHttp(HOST, STUDIO_PORT, { onDown: 'The studio service is restarting. Try again in a moment.' });
app.use((req, res, next) => (isStudioHttp(req.path) ? toStudio(req, res) : next()));

app.get('/api/stream/status', (_req, res) => res.json(ingest.status()));
/** End stream (used when no window or engine page is connected to the output). */
app.post('/api/stream/stop', (_req, res) => { ingest.stop('user'); res.json({ ok: true }); });

// Media sources: the engine's heartbeats keep each layer's stream running.
app.post('/api/media/ensure', express.json(), wrap(async (req, res) => res.json(media.ensure(String(req.body?.id || ''), req.body?.url))));
app.post('/api/media/:id/restart', (req, res) => { media.restart(req.params.id); res.json({ ok: true }); });
app.delete('/api/media/:id', (req, res) => { media.release(req.params.id); res.json({ ok: true }); });
app.use('/media', express.static(MEDIA_DIR, { fallthrough: false, setHeaders: (res) => res.setHeader('Cache-Control', 'no-store') }));
// A playlist that isn't there yet (a media layer still starting) is a normal 404 the player retries.
app.use('/media', (err, _req, res, next) => (err.status === 404 ? res.status(404).end() : next(err)));

// Pipeline timing reports from whatever makes the stream (latest is enough).
let diag = null;
app.post('/api/diag', express.json(), (req, res) => { diag = { at: new Date().toISOString(), ...req.body }; res.json({ ok: true }); });
app.get('/api/diag', (_req, res) => res.json({ studio: diag, output: ingest.status(), plugins: plugins.stats() }));
app.get('/api/engine', (_req, res) => res.json(engine.status()));
app.get('/api/plugins/stats', (_req, res) => res.json(plugins.stats()));

app.use('/uploads', express.static(UPLOAD_DIR, { fallthrough: false }));
app.use('/plugins', express.static(path.join(ROOT, 'plugins'), { fallthrough: false }));
if (!DEV) {
  app.use(express.static(BUILD));
  app.get('*', (_req, res) => res.sendFile(path.join(BUILD, 'index.html')));
}

// A stream that was running when this service stopped (crash, update) carries on;
// after a reboot/power-off it's over. The studio adopts or ends its YouTube broadcast.
{
  const r = await ingest.restore(loadSettings).catch((e) => (console.error('[output] restore failed', e), null));
  if (r?.rec.destination === 'youtube') {
    studio('restored', { result: r.result }, { tries: 40 }).catch((e) => console.error('[engine] could not reach the studio about the restored stream:', e.message));
  }
}

// ---- WebSockets ----
const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (!sameOrigin(req)) return socket.destroy(); // block other websites from driving the engine
  if (isStudioWs(url.pathname)) return proxyUpgrade(req, socket, head, HOST, STUDIO_PORT);
  if (url.pathname === '/ws/control') {
    wss.handleUpgrade(req, socket, head, (ws) => engine.attach(ws, url.searchParams.get('role'), url.searchParams.get('token')));
    return;
  }
  if (url.pathname === '/ws/plugin') {
    wss.handleUpgrade(req, socket, head, (ws) => plugins.attach(ws, url.searchParams.get('id') || ''));
    return;
  }
  if (url.pathname !== '/ws/ingest') return socket.destroy();
  // Program output: page → WebSocket → FFmpeg → RTMP/file.
  // resume=1: rejoin the running stream (after a reload) and never start one.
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
  wss.handleUpgrade(req, socket, head, (ws) => ingest.attach(ws, { start: true, destination, settings: { ...settings, orientation: url.searchParams.get('orient') === 'landscape' ? 'landscape' : 'portrait' }, meta }));
});

// Keep the stream going through unexpected errors in any one part.
process.on('uncaughtException', (e) => console.error('[engine] uncaught error (kept running):', e));
process.on('unhandledRejection', (e) => console.error('[engine] unhandled rejection (kept running):', e));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await engine.shutdown().catch(() => {});
    await plugins.shutdown().catch(() => {});
    await media.shutdown().catch(() => {});
    process.exit(0);
  });
}

server.listen(ENGINE_PORT, HOST, () => {
  console.log(`vStream engine → ${ENGINE_URL} (v${running.version}${running.commit ? ` ${running.commit}` : ''})`);
  loadSettings().then((s) => engine.setWanted(s.engine !== 'window'));
});
