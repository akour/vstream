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
const TAG_PROGRAM = 0x50; // 'P'

export function createEngineHost({ baseUrl }) {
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

  const sendJson = (ws, msg) => ws.readyState === 1 && ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  function setInfo(next) {
    info = { ...info, ...next };
    for (const ws of controls) sendJson(ws, { type: 'engine', ...info });
  }
  function sendWatchers() {
    if (engineWs) sendJson(engineWs, { type: 'watchers', n: controls.size });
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
        defaultViewport: { width: 1280, height: 720 },
        args: [
          '--enable-gpu', '--use-angle=gl-egl', // draw on the graphics chip (falls back to software by itself)
          '--autoplay-policy=no-user-gesture-required',
          '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
          '--disable-features=IntensiveWakeUpThrottling',
        ],
      });
      browser = b;
      b.on('disconnected', () => {
        if (browser !== b) return;
        browser = null;
        setInfo({ state: 'down', error: 'The engine stopped; restarting it…' });
        scheduleRestart();
      });
      const page = (await b.pages())[0] ?? (await b.newPage());
      page.on('console', (m) => {
        if (m.type() === 'error') console.error('[engine]', m.text().slice(0, 300));
      });
      page.on('pageerror', (e) => console.error('[engine] page error:', String(e.message || e).slice(0, 300)));
      page.on('error', () => b.close().catch(() => {})); // the page crashed: start over
      await page.goto(`${baseUrl}/?engine=${encodeURIComponent(token)}`, { waitUntil: 'load', timeout: 30_000 });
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

  function scheduleRestart() {
    clearTimeout(restartTimer);
    if (wanted) restartTimer = setTimeout(() => void launch(), RESTART_MS);
  }

  function attachEngine(ws) {
    engineWs?.close();
    engineWs = ws;
    sendWatchers();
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

  function attachControl(ws) {
    controls.add(ws);
    sendJson(ws, { type: 'engine', ...info });
    if (lastStatus) sendJson(ws, lastStatus);
    if (lastSources) sendJson(ws, lastSources);
    if (lastProgram) ws.send(lastProgram, { binary: true });
    sendWatchers();
    ws.on('message', (data, isBinary) => {
      if (!engineWs || engineWs.readyState !== 1) {
        if (!isBinary && /"type":"start"/.test(String(data))) {
          sendJson(ws, { type: 'status', status: { state: 'failed', error: 'The vStream engine is not running yet. Try again in a moment.' } });
        }
        return;
      }
      if (isBinary) {
        if (engineWs.bufferedAmount < 1024 * 1024) engineWs.send(data, { binary: true }); // the mic
        return;
      }
      const text = String(data);
      if (!/^\{"type":"(state|start|stop|cmd)"/.test(text)) return;
      engineWs.send(text);
    });
    ws.on('close', () => {
      controls.delete(ws);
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
    status: () => ({ ...info, windows: controls.size }),
    async shutdown() {
      wanted = false;
      clearTimeout(restartTimer);
      await browser?.close().catch(() => {});
    },
  };
}
