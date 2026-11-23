import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

/**
 * Plugin layers work like OBS browser sources: each one is a web page that a
 * headless Chromium renders at the layer's size. Frames are captured with the
 * DevTools screencast (PNG with alpha when transparent, JPEG otherwise) and
 * streamed to the studio over a WebSocket, where they are drawn into the canvas.
 *
 * Each page gets its own window: Chromium only paints the front tab of a
 * window, so tabs sharing a window would freeze.
 *
 * Capturing is most of the cost (every frame is read back and compressed), so
 * a page is only captured while a studio shows it, and at most at the stream's
 * 30 fps. A page nobody shows is frozen (keeps its state, uses no CPU).
 */

const IDLE_CLOSE_MS = 15_000;
// Binary messages to the studio: images start with their PNG/JPEG magic bytes,
// audio chunks start with 'A'.
const AUDIO_TAG = Buffer.from('A');
const AUDIO_TAP = fs.readFileSync(new URL('./audio-tap.js', import.meta.url), 'utf8');
const MAX_SIDE = 1920;
const MIN_SIDE = 16;

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const home = os.homedir();
  const candidates = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/brave-browser'];
  for (const [base, sub] of [[path.join(home, '.cache/ms-playwright'), 'chrome-linux64/chrome'], [path.join(home, '.cache/puppeteer/chrome'), 'chrome-linux64/chrome']]) {
    try {
      const dirs = fs.readdirSync(base).filter((d) => /^(chromium-\d+|linux-[\d.]+)$/.test(d)).sort().reverse();
      candidates.push(...dirs.map((d) => path.join(base, d, sub)));
    } catch { /* not installed */ }
  }
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function cleanConfig(raw, baseUrl) {
  let url = String(raw.url || '').trim();
  if (url.startsWith('/')) url = baseUrl + url; // built-in plugins are served by this backend
  if (url && !/^https?:\/\//i.test(url)) throw new Error('Plugin URL must start with http:// or https://');
  const side = (v) => Math.max(MIN_SIDE, Math.min(MAX_SIDE, Math.round(Number(v) || 0)));
  return {
    url,
    width: side(raw.width),
    height: side(raw.height),
    transparent: raw.transparent !== false,
    css: typeof raw.css === 'string' ? raw.css.slice(0, 20_000) : '',
  };
}

export function createPluginHost({ baseUrl }) {
  let browserPromise = null;
  const sessions = new Map(); // layerId -> session

  function browser() {
    if (!browserPromise) {
      const executablePath = findChrome();
      if (!executablePath) return Promise.reject(new Error('No Chromium found. Install Chrome/Chromium or set CHROME_PATH.'));
      browserPromise = puppeteer
        .launch({
          executablePath,
          headless: true,
          defaultViewport: null,
          args: [
            '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows', '--hide-scrollbars', '--mute-audio',
            '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1',
          ],
        })
        .then((b) => {
          b.on('disconnected', () => {
            browserPromise = null;
            for (const s of sessions.values()) {
              s.page = null;
              s.capturing = false;
              s.applied = null;
              broadcastStatus(s, { state: 'error', error: 'Plugin browser stopped. Press Reload.' });
            }
          });
          return b;
        })
        .catch((e) => {
          browserPromise = null;
          throw e;
        });
    }
    return browserPromise;
  }

  let control = null;
  async function controlSession(b) {
    if (!control || control.browser !== b) {
      const page = (await b.pages())[0] ?? (await b.newPage());
      control = { browser: b, session: await page.createCDPSession() };
    }
    return control.session;
  }

  async function openPage(s) {
    const b = await browser();
    const marker = `about:blank#vss-${s.id}-${Date.now()}`;
    // Ask for a new *window* (not a tab) via CDP; routed through the browser's
    // initial page, since browser.target() is not always available.
    const control = await controlSession(b);
    await control.send('Target.createTarget', { url: marker, newWindow: true });
    const target = await b.waitForTarget((t) => t.url() === marker, { timeout: 10_000 });
    const page = await target.page();
    const cdp = await page.createCDPSession();
    cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      s.last = Buffer.from(data, 'base64');
      s.frames = (s.frames || 0) + 1;
      for (const ws of s.clients) {
        // Skip clients that are behind; they will get the next frame.
        if (ws.readyState === 1 && ws.bufferedAmount < 4 * 1024 * 1024) ws.send(s.last, { binary: true });
      }
    });
    // Page audio: PCM chunks from the injected tap, forwarded as 'A' + s16le 48 kHz stereo.
    await page.exposeFunction('__vssAudio', (b64) => {
      const msg = Buffer.concat([AUDIO_TAG, Buffer.from(String(b64), 'base64')]);
      for (const ws of s.clients) if (ws.readyState === 1 && ws.bufferedAmount < 1024 * 1024) ws.send(msg, { binary: true });
    });
    await page.evaluateOnNewDocument(AUDIO_TAP);
    page.on('domcontentloaded', () => injectCss(s).catch(() => {}));
    // Status comes from apply() (goto success/failure); page script errors are only a warning.
    page.on('pageerror', (e) => broadcastStatus(s, { warning: String(e.message || e).slice(0, 200) }));
    s.page = page;
    s.cdp = cdp;
    s.windowId = null;
    s.frozen = false;
  }

  async function injectCss(s) {
    if (!s.page) return;
    await s.page.evaluate((css) => {
      let el = document.getElementById('__vss_css');
      if (!css) return el?.remove();
      if (!el) {
        el = document.createElement('style');
        el.id = '__vss_css';
        (document.head || document.documentElement).appendChild(el);
      }
      el.textContent = css;
    }, s.config.css);
  }

  function broadcastStatus(s, status) {
    s.status = { ...s.status, ...status };
    const msg = JSON.stringify({ type: 'status', status: s.status });
    for (const ws of s.clients) if (ws.readyState === 1) ws.send(msg);
  }

  /** Brings the page in line with s.config. Serialized per session. */
  function apply(s, { reload = false } = {}) {
    s.queue = s.queue.then(async () => {
      const want = s.config;
      try {
        if (!s.page) await openPage(s);
        const had = s.applied ?? {};
        if (had.width !== want.width || had.height !== want.height || had.transparent !== want.transparent) {
          await stopCapture(s);
          await s.page.setViewport({ width: want.width, height: want.height, deviceScaleFactor: 1 });
          await s.cdp.send('Emulation.setDefaultBackgroundColorOverride', want.transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {});
          if (wanted(s)) await startCapture(s, want);
        }
        if (reload || had.url !== want.url) {
          s.applied = { ...had, ...want, url: want.url };
          broadcastStatus(s, { state: want.url ? 'loading' : 'empty', error: '', warning: '' });
          if (want.url) {
            await s.page.goto(want.url, { waitUntil: 'load', timeout: 20_000 });
            broadcastStatus(s, { state: 'ready', error: '', title: await s.page.title().catch(() => '') });
          } else {
            await s.page.goto('about:blank');
          }
        } else if (had.css !== want.css) {
          await injectCss(s);
        }
        s.applied = { ...want };
        syncCapture(s); // freeze it if nobody shows it
        // Nudge a repaint so a fresh frame arrives even for static pages.
        await s.page.evaluate(() => document.documentElement.style.setProperty('--vss-tick', String(Date.now()))).catch(() => {});
      } catch (e) {
        broadcastStatus(s, { state: 'error', error: e.message.split('\n')[0].slice(0, 200) });
      }
    });
  }

  /** Frames are wanted while any studio tab shows this layer (tabs that never say are counted as showing). */
  const wanted = (s) => [...s.clients].some((ws) => s.wants.get(ws) !== false);

  async function startCapture(s, cfg) {
    await s.cdp.send('Page.startScreencast', {
      format: cfg.transparent ? 'png' : 'jpeg',
      quality: 85,
      maxWidth: cfg.width,
      maxHeight: cfg.height,
      everyNthFrame: 2, // headless Chromium paints at 60 Hz; the stream is 30 fps
    });
    s.capturing = true;
  }

  async function stopCapture(s) {
    if (s.capturing) await s.cdp?.send('Page.stopScreencast').catch(() => {});
    s.capturing = false;
  }

  /** Starts or pauses capturing to match whether anyone shows the layer. */
  function syncCapture(s) {
    s.queue = s.queue.then(async () => {
      if (!s.page || !s.cdp || !s.applied) return; // apply() starts it once the page is ready
      const on = wanted(s);
      if (on === s.capturing && (on || s.frozen)) return;
      if (!on) {
        await stopCapture(s);
        await setFrozen(s, true);
        s.frozen = true;
        return;
      }
      if (s.frozen) {
        await setFrozen(s, false);
        s.frozen = false;
      }
      await startCapture(s, s.applied);
      // Nudge a repaint so a fresh frame arrives even for static pages.
      await s.page.evaluate(() => document.documentElement.style.setProperty('--vss-tick', String(Date.now()))).catch(() => {});
    }).catch(() => {});
  }

  /**
   * Nobody shows the page: minimize its window and freeze it (no animations,
   * timers or drawing; its state is kept) until it's needed again. Chromium
   * only freezes hidden pages, hence the minimize.
   */
  async function setFrozen(s, frozen) {
    try {
      const ctl = await controlSession(await browser());
      if (s.windowId == null) {
        const { targetInfo } = await s.cdp.send('Target.getTargetInfo');
        s.windowId = (await ctl.send('Browser.getWindowForTarget', { targetId: targetInfo.targetId })).windowId;
      }
      if (frozen) {
        await ctl.send('Browser.setWindowBounds', { windowId: s.windowId, bounds: { windowState: 'minimized' } });
        await s.cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      } else {
        await s.cdp.send('Page.setWebLifecycleState', { state: 'active' });
        await ctl.send('Browser.setWindowBounds', { windowId: s.windowId, bounds: { windowState: 'normal' } });
      }
    } catch { /* best effort: an unfrozen page only costs some CPU */ }
  }

  async function close(s) {
    sessions.delete(s.id);
    await s.queue.catch(() => {});
    await s.page?.close().catch(() => {});
  }

  /** One WebSocket per plugin layer per studio tab. */
  function attach(ws, layerId) {
    if (!/^[\w-]{1,64}$/.test(layerId)) return ws.close();
    let s = sessions.get(layerId);
    if (!s) {
      s = { id: layerId, clients: new Set(), wants: new Map(), capturing: false, config: null, applied: null, page: null, cdp: null, last: null, status: { state: 'idle' }, queue: Promise.resolve(), closeTimer: null };
      sessions.set(layerId, s);
    }
    const session = s;
    clearTimeout(session.closeTimer);
    session.clients.add(ws);
    ws.send(JSON.stringify({ type: 'status', status: session.status }));
    if (session.last) ws.send(session.last, { binary: true });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg.type === 'config') {
        try {
          const next = cleanConfig(msg, baseUrl);
          if (JSON.stringify(next) === JSON.stringify(session.config)) return;
          session.config = next;
          apply(session);
        } catch (e) {
          ws.send(JSON.stringify({ type: 'status', status: { state: 'error', error: e.message } }));
        }
      } else if (msg.type === 'reload' && session.config) {
        apply(session, { reload: true });
      } else if (msg.type === 'active') {
        session.wants.set(ws, !!msg.active);
        syncCapture(session);
      }
    });
    ws.on('close', () => {
      session.clients.delete(ws);
      session.wants.delete(ws);
      syncCapture(session);
      if (!session.clients.size) session.closeTimer = setTimeout(() => close(session), IDLE_CLOSE_MS);
    });
  }

  /** Frames per second each plugin page delivered over the last call interval. */
  let lastStats = { at: Date.now(), frames: new Map() };
  function stats() {
    const now = Date.now();
    const dt = (now - lastStats.at) / 1000;
    const out = [];
    for (const s of sessions.values()) {
      const prev = lastStats.frames.get(s.id) ?? 0;
      out.push({ id: s.id, url: s.config?.url || '', size: s.config ? `${s.config.width}x${s.config.height}` : '', format: s.config?.transparent ? 'png' : 'jpeg', capturing: !!s.capturing, fps: +(((s.frames || 0) - prev) / dt).toFixed(1) });
    }
    lastStats = { at: now, frames: new Map([...sessions.values()].map((s) => [s.id, s.frames || 0])) };
    return out;
  }

  async function shutdown() {
    if (browserPromise) await (await browserPromise.catch(() => null))?.close();
  }

  return { attach, shutdown, stats };
}
