import crypto from 'node:crypto';
import puppeteer from 'puppeteer-core';
import { findChrome } from './plugins.mjs';

/**
 * The vStream engine: the studio page in "engine mode", run in a hidden
 * Chromium on this machine. It draws the program on the graphics chip, mixes
 * the audio and streams, so the studio window (or windows, on other computers
 * later) is only a remote control and doesn't need to stay open.
 *
 * /ws/control relays between the engine (role=engine, with this run's token)
 * and studio windows (role=control): scene state, start/stop and the mic one
 * way; status, preview pictures, levels and monitor audio the other way.
 */

const RESTART_MS = 3000;
const DEBUG = Boolean(process.env.VSTREAM_ENGINE_DEBUG);
const GPU_CHECK_MS = 30_000;
/** Extra Chromium flags for the engine on this machine (space-separated), e.g. for GPU troubleshooting. */
const EXTRA_ARGS = (process.env.VSTREAM_ENGINE_ARGS || '').split(/\s+/).filter(Boolean);
const TAG_PROGRAM = 0x50; // 'P'

export function createEngineHost({ baseUrl, onStopRequested }) {
  const token = crypto.randomBytes(18).toString('base64url');
  let wanted = false;
  let browser = null;
  let launching = null;
  let engineWs = null;
  let info = { state: 'down', error: '' };
  let restartTimer = null;
  const controls = new Set();
  // The latest of each, for windows that connect later.
  let lastStatus = null;
  let lastSources = null;
  let lastProgram = null;
  // The scenes as the studio windows last set them (the latest 'state' from any window). Every window
  // follows it, and a window that (re)connects takes it instead of pushing its own, older copy:
  // two windows with different copies used to flip the program between their scenes.
  let lastState = null;
  const STATE_INITIAL = '{"type":"state","initial":true,';
  /** What the engine's Chromium actually runs on the graphics chip ('enabled') or in software. */
  let gpu = null;

  const sendJson = (ws, msg) => ws.readyState === 1 && ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  function setInfo(next) {
    info = { ...info, ...next };
    for (const ws of controls) sendJson(ws, { type: 'engine', ...info });
  }
  const visible = new Map(); // window → on screen?
  function sendWatchers() {
    const shown = [...controls].filter((ws) => visible.get(ws) !== false).length;
    if (engineWs) sendJson(engineWs, { type: 'watchers', n: controls.size, visible: shown });
  }

  async function launch() {
    if (!wanted || browser || launching) return;
    const executablePath = findChrome();
    if (!executablePath) {
      setInfo({ state: 'down', error: 'No Chromium found for the engine. Install Chrome/Chromium or set CHROME_PATH.' });
      return;
    }
    setInfo({ state: 'starting', error: '' });
    launching = (async () => {
      const b = await puppeteer.launch({
        executablePath,
        headless: true,
        dumpio: DEBUG, // VSTREAM_ENGINE_DEBUG=1: Chromium's own messages (GPU process errors…) go to the log
        defaultViewport: { width: 1280, height: 720 },
        args: [
          '--enable-gpu', '--use-angle=gl-egl', // draw on the graphics chip (falls back to software by itself)
          // Hardware video decoding hands the canvas frames the GPU can't read back on some drivers
          // (Steam Deck): the GPU process crashes and Chromium falls back to drawing everything in
          // software. Media layers are decoded on the CPU instead (they're capped at ~720p30).
          '--disable-accelerated-video-decode',
          '--autoplay-policy=no-user-gesture-required',
          '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
          // Phone cameras (WebRTC, no STUN): real local addresses, not mDNS names a phone may not resolve.
          '--disable-features=IntensiveWakeUpThrottling,WebRtcHideLocalIpsWithMdns',
          ...EXTRA_ARGS,
        ],
      });
      browser = b;
      b.on('disconnected', () => {
        if (browser !== b) return;
        browser = null;
        setInfo({ state: 'down', error: 'The engine stopped; restarting it…' });
        scheduleRestart();
      });
      // Phone cameras (WebRTC): Chrome offers all its network addresses (the Tailscale one too, which a
      // firewall like the Deck's lets through) only to a page allowed to use a camera or mic. The engine
      // never opens one; this only widens the addresses a phone can reach it on.
      await b.defaultBrowserContext().overridePermissions(baseUrl, ['camera', 'microphone']).catch(() => {});
      const page = (await b.pages())[0] ?? (await b.newPage());
      page.on('console', (m) => {
        if (m.type() === 'error') console.error('[engine]', m.text().slice(0, 300));
      });
      page.on('pageerror', (e) => console.error('[engine] page error:', String(e.message || e).slice(0, 300)));
      page.on('error', () => b.close().catch(() => {})); // the page crashed: start over
      await page.goto(`${baseUrl}/?engine=${encodeURIComponent(token)}`, { waitUntil: 'load', timeout: 30_000 });
      void checkGpu(b);
    })()
      .catch((e) => {
        console.error('[engine] could not start:', e.message);
        setInfo({ state: 'down', error: `The engine could not start: ${e.message.split('\n')[0]}` });
        const b = browser;
        browser = null;
        b?.close().catch(() => {});
        scheduleRestart();
      })
      .finally(() => { launching = null; });
    return launching;
  }

  async function checkGpu(b = browser) {
    if (!b) return;
    try {
      const s = await b.target().createCDPSession();
      const f = (await s.send('SystemInfo.getInfo')).gpu.featureStatus || {};
      await s.detach().catch(() => {});
      const next = { canvas: f['2d_canvas'] || '', compositing: f.gpu_compositing || '', videoDecode: f.video_decode || '', videoEncode: f.video_encode || '' };
      if (gpu && gpu.canvas === 'enabled' && next.canvas !== 'enabled') console.error('[engine] lost the graphics chip: drawing in software now', JSON.stringify(next));
      gpu = next;
    } catch { /* browser going away */ }
  }
  setInterval(() => void checkGpu(), GPU_CHECK_MS).unref();

  function scheduleRestart() {
    clearTimeout(restartTimer);
    if (wanted) restartTimer = setTimeout(() => void launch(), RESTART_MS);
  }

  // Studio windows are devices (a phone, the laptop): their names, for picking a phone camera,
  // and whose microphone is the stream's.
  const deviceOf = new Map(); // control ws → { dev, name }
  const names = new Map(); // dev → name (kept after it disconnects, so its layers still say whose camera)
  function devicesMsg() {
    const online = new Set([...deviceOf.values()].map((d) => d.dev));
    return { type: 'devices', list: [...names].map(([dev, name]) => ({ dev, name, online: online.has(dev) })) };
  }
  function broadcastDevices() {
    const m = devicesMsg();
    for (const c of controls) sendJson(c, m);
    if (engineWs) sendJson(engineWs, m);
  }
  const micOwnerMsg = () => ({ type: 'micOwner', dev: (micOwner && deviceOf.get(micOwner)?.dev) || '' });
  function setMicOwner(ws) {
    if (micOwner === ws) return;
    micOwner = ws;
    const m = micOwnerMsg();
    for (const c of controls) sendJson(c, m);
  }

  function attachEngine(ws) {
    engineWs?.close();
    engineWs = ws;
    sendWatchers();
    sendJson(ws, devicesMsg());
    if (lastState) sendJson(ws, lastState); // a restarted engine picks up where the windows are
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = data;
        if (buf[0] === TAG_PROGRAM) lastProgram = buf;
        for (const c of controls) if (c.readyState === 1 && c.bufferedAmount < 2 * 1024 * 1024) c.send(buf, { binary: true });
        return;
      }
      const text = String(data);
      let msg;
      try { msg = JSON.parse(text); } catch { return; }
      if (msg.type === 'ready') return setInfo({ state: 'running', error: '' });
      if (msg.type === 'status') lastStatus = text;
      else if (msg.type === 'sources') lastSources = text;
      for (const c of controls) sendJson(c, text);
    });
    ws.on('close', () => {
      if (engineWs !== ws) return;
      engineWs = null;
      if (info.state === 'running') setInfo({ state: 'starting', error: '' });
    });
    ws.on('error', () => {});
  }

  // One microphone goes into the stream: the window that started it (or, once that one is
  // gone or quiet, the first that sends). Two windows sending at once (laptop + phone)
  // would interleave in one audio queue and garble the stream.
  let micOwner = null;
  let micOwnerAt = 0;
  function attachControl(ws) {
    controls.add(ws);
    sendJson(ws, { type: 'engine', ...info });
    if (lastStatus) sendJson(ws, lastStatus);
    if (lastSources) sendJson(ws, lastSources);
    if (lastProgram) ws.send(lastProgram, { binary: true });
    if (lastState) sendJson(ws, lastState);
    sendJson(ws, devicesMsg());
    sendJson(ws, micOwnerMsg());
    sendWatchers();
    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        const t = String(data);
        if (t.startsWith('{"type":"hello"')) {
          try {
            const m = JSON.parse(t);
            const dev = String(m.dev || '').slice(0, 40), name = String(m.name || 'Device').slice(0, 60);
            if (dev) { deviceOf.set(ws, { dev, name }); names.set(dev, name); broadcastDevices(); }
          } catch { /* ignore */ }
          return;
        }
        if (t.startsWith('{"type":"mic"')) { micOwnerAt = Date.now(); setMicOwner(ws); return; } // "use this device's mic"
        if (t.startsWith('{"type":"state"')) {
          if (t.startsWith(STATE_INITIAL)) {
            if (lastState) return sendJson(ws, lastState); // the windows already have newer scenes: follow them
            lastState = '{"type":"state",' + t.slice(STATE_INITIAL.length);
          } else lastState = t;
          for (const c of controls) if (c !== ws) sendJson(c, lastState);
          if (engineWs?.readyState === 1) engineWs.send(lastState);
          return;
        }
      }
      if (!engineWs || engineWs.readyState !== 1) {
        if (!isBinary && /"type":"start"/.test(String(data))) {
          sendJson(ws, { type: 'status', status: { state: 'failed', error: 'The vStream engine is not running yet. Try again in a moment.' } });
        }
        return;
      }
      if (isBinary) {
        const now = Date.now();
        if (micOwner && micOwner !== ws && controls.has(micOwner) && now - micOwnerAt < 2000) return; // someone else's mic is on
        setMicOwner(ws);
        micOwnerAt = now;
        if (engineWs.bufferedAmount < 1024 * 1024) engineWs.send(data, { binary: true }); // the mic
        return;
      }
      const text = String(data);
      if (text.startsWith('{"type":"view"')) {
        try { visible.set(ws, JSON.parse(text).visible !== false); } catch { /* ignore */ }
        return sendWatchers();
      }
      if (!/^\{"type":"(state|start|stop|cmd|rtc)"/.test(text)) return;
      if (text.startsWith('{"type":"start"')) { setMicOwner(ws); micOwnerAt = Date.now(); }
      engineWs.send(text);
      if (text.startsWith('{"type":"stop"')) onStopRequested?.();
    });
    ws.on('close', () => {
      controls.delete(ws);
      visible.delete(ws);
      if (micOwner === ws) setMicOwner(null);
      if (deviceOf.delete(ws)) broadcastDevices();
      sendWatchers();
    });
    ws.on('error', () => {});
  }

  return {
    /** Runs the engine (and keeps it running) while wanted. */
    async setWanted(on) {
      wanted = on;
      clearTimeout(restartTimer);
      if (on) return launch();
      const b = browser;
      browser = null;
      setInfo({ state: 'down', error: '' });
      await b?.close().catch(() => {});
    },
    attach(ws, role, givenToken) {
      if (role === 'engine') {
        const a = Buffer.from(String(givenToken || ''));
        const b = Buffer.from(token);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return ws.close();
        return attachEngine(ws);
      }
      return attachControl(ws);
    },
    status: () => ({ ...info, windows: controls.size, gpu }),
    async shutdown() {
      wanted = false;
      clearTimeout(restartTimer);
      await browser?.close().catch(() => {});
    },
  };
}
