import { remoteCamStatuses, startRemoteCamReceiver } from './remoteCam';
import { allChannelLevels, audioSettings, captureMonitorMix, pushRemoteMic, startAudio } from './audio';
import './games'; // game state (cards, highlights) for drawing
import { TAG_EDIT, TAG_MIC, TAG_MIC_OPUS, TAG_MONITOR, TAG_MONITOR_OPUS, TAG_PROGRAM, TAG_THUMB, connectControl, onControl, onControlBinary, onControlOpen, sendControl, sendControlBinary } from './control';
import { programCanvas, setEngineIdle } from './engine';
import { allMediaStatuses, reloadMedia, setMediaPaused, startMediaSync } from './mediaSources';
import { peekCameras } from './media';
import { BUSY_STATES, onOutputStatus, outputStatusNow, rejoinIfLive, startOutput, stopOutput } from './output';
import { allPluginStatuses, reloadPlugin, setPluginsPaused, startPluginSync } from './plugins';
import { createOpusDecoder, createOpusEncoder, opusSupported, type OpusDecoderHandle } from './opus';
import { renderFrame } from './renderer';
import { findScene, getState, loadProject, setState } from './store';
import { CANVAS_H, CANVAS_W } from './types';

/**
 * The vStream engine: this page, run by the backend in a hidden browser.
 * It draws the program, mixes the audio and streams; studio windows control
 * it over the control channel and see its pictures.
 */

// The studio windows' pictures: 360×640, or 640×360 for a landscape stage.
let PREVIEW_W = 360;
let PREVIEW_H = 640;
const PREVIEW_MS = 100; // 10 pictures a second for the studio windows…
const PREVIEW_HIDDEN_MS = 2000; // …and one every 2 s while none of them is on screen
const PREVIEW_QUALITY = 0.6;
const PREVIEW_TYPE = 'image/webp'; // about a third smaller than JPEG at the same look

let watchers = 0;
let visibleWatchers = 0; // windows on screen (not minimized or in a background tab)
let lastPreview = 0;

let settled = false; // don't idle before a running stream had the chance to be picked up again
function updateIdle() {
  if (!settled) return;
  // Nothing to draw for: no window watching, and no stream or recording running.
  const idle = watchers === 0 && !BUSY_STATES.includes(outputStatusNow().state);
  setEngineIdle(idle);
  setPluginsPaused(idle);
  setMediaPaused(idle);
}

/** Small JPEG of a canvas (or of a scene drawn for the occasion). */
function makePreview() {
  const c = new OffscreenCanvas(PREVIEW_W, PREVIEW_H); // resized by fitPreviews()
  const ctx = c.getContext('2d', { alpha: false })!;
  return { c, ctx };
}
const program = makePreview();
const edit = makePreview();
let encoding = false;
function fitPreviews() {
  [PREVIEW_W, PREVIEW_H] = CANVAS_W > CANVAS_H ? [640, 360] : [360, 640];
  const [tw, th] = CANVAS_W > CANVAS_H ? [192, 108] : [108, 192];
  for (const c of [program.c, edit.c]) if (c.width !== PREVIEW_W || c.height !== PREVIEW_H) { c.width = PREVIEW_W; c.height = PREVIEW_H; }
  if (thumb.width !== tw || thumb.height !== th) { thumb.width = tw; thumb.height = th; }
}

async function sendPreviews() {
  if (encoding || watchers === 0) return;
  fitPreviews();
  const now = performance.now();
  if (now - lastPreview < (visibleWatchers > 0 ? PREVIEW_MS : PREVIEW_HIDDEN_MS) - 5) return;
  lastPreview = now;
  encoding = true;
  try {
    const { project, transition } = getState();
    program.ctx.drawImage(programCanvas, 0, 0, PREVIEW_W, PREVIEW_H);
    const jobs: Promise<void>[] = [
      program.c.convertToBlob({ type: PREVIEW_TYPE, quality: PREVIEW_QUALITY }).then(async (b) => { sendControlBinary(TAG_PROGRAM, await b.arrayBuffer(), 512 * 1024); }),
    ];
    // The scene a window is editing, when it isn't the one on air.
    const editSceneId = getState().targetSceneId;
    if (editSceneId && (editSceneId !== project.liveSceneId || project.studioMode) && !transition) {
      const scene = findScene(project, editSceneId);
      if (scene.id === editSceneId) {
        edit.ctx.setTransform(PREVIEW_W / CANVAS_W, 0, 0, PREVIEW_H / CANVAS_H, 0, 0);
        renderFrame(edit.ctx as unknown as CanvasRenderingContext2D, { scene, placeholders: true });
        edit.ctx.setTransform(1, 0, 0, 1, 0, 0);
        jobs.push(edit.c.convertToBlob({ type: PREVIEW_TYPE, quality: PREVIEW_QUALITY }).then(async (b) => { sendControlBinary(TAG_EDIT, await b.arrayBuffer(), 512 * 1024); }));
      }
    }
    await Promise.all(jobs);
  } catch (e) {
    console.error('[engine] preview', e);
  } finally {
    encoding = false;
  }
}

/** Small pictures of every scene for the windows' scenes list. */
const thumb = new OffscreenCanvas(108, 192);
const thumbCtx = thumb.getContext('2d', { alpha: false })!;
let thumbing = false;
async function sendThumbs() {
  if (thumbing || watchers === 0) return;
  fitPreviews();
  thumbing = true;
  try {
    for (const scene of getState().project.scenes) {
      thumbCtx.setTransform(thumb.width / CANVAS_W, 0, 0, thumb.height / CANVAS_H, 0, 0);
      peekCameras(() => renderFrame(thumbCtx as unknown as CanvasRenderingContext2D, { scene, placeholders: false }));
      thumbCtx.setTransform(1, 0, 0, 1, 0, 0);
      const jpeg = new Uint8Array(await (await thumb.convertToBlob({ type: 'image/jpeg', quality: 0.7 })).arrayBuffer());
      const id = new TextEncoder().encode(scene.id).slice(0, 255);
      const msg = new Uint8Array(1 + id.length + jpeg.length);
      msg[0] = id.length; msg.set(id, 1); msg.set(jpeg, 1 + id.length);
      sendControlBinary(TAG_THUMB, msg, 512 * 1024);
    }
  } catch (e) {
    console.error('[engine] thumbnails', e);
  } finally {
    thumbing = false;
  }
}

/** Is any source on screen set to be monitored (heard on the windows' speakers)? */
function anyMonitored() {
  const { project: p } = getState();
  const shown = new Set([p.liveSceneId, p.studioMode ? p.previewSceneId : '']);
  return p.scenes.some((sc) => shown.has(sc.id) && sc.layers.some((l) => (l.type === 'plugin' || l.type === 'media') && l.visible && audioSettings(l).monitor !== 'off'));
}

/** The monitor mix goes to the windows only while someone watches and something is monitored; as Opus when possible. */
let stopMonitor: (() => void) | null = null;
async function syncMonitor() {
  const want = watchers > 0 && anyMonitored();
  if (want && !stopMonitor) {
    try {
      const opus = await opusSupported();
      if (stopMonitor) return;
      const enc = opus ? createOpusEncoder((pkt) => sendControlBinary(TAG_MONITOR_OPUS, pkt, 256 * 1024)) : null;
      const stop = captureMonitorMix((pcm) => (enc ? enc.push(pcm) : sendControlBinary(TAG_MONITOR, pcm, 256 * 1024)));
      stopMonitor = () => { stop(); enc?.close(); };
    } catch { /* audio not started yet: retried on the next change */ }
  } else if (!want && stopMonitor) {
    stopMonitor();
    stopMonitor = null;
  }
}

let micDecoder: OpusDecoderHandle | null = null;

export async function runEngine() {
  document.title = 'vStream engine';
  await loadProject();
  startPluginSync();
  startMediaSync();
  startRemoteCamReceiver(); // phone (and other devices') cameras over WebRTC
  await startAudio().catch((e) => console.error('[engine] audio', e));

  onControl((msg) => {
    switch (msg.type) {
      case 'state': {
        const t = msg.transition;
        setState((s) => ({
          ...s,
          project: msg.project ?? s.project,
          // Keep our own running transition's clock if it is the same one.
          transition: t
            ? (s.transition && s.transition.fromId === t.fromId && s.transition.toId === t.toId ? s.transition : { ...t, start: performance.now() - (t.elapsed || 0) })
            : null,
        }));
        setState((s) => ({ ...s, targetSceneId: msg.editSceneId || s.project.liveSceneId }));
        break;
      }
      case 'start':
        void startOutput({ micDeviceId: null, quality: msg.quality || 1280 });
        break;
      case 'stop':
        stopOutput();
        break;
      case 'cmd':
        if (msg.name === 'reloadPlugin') reloadPlugin(msg.id);
        else if (msg.name === 'reloadMedia') reloadMedia(msg.id);
        break;
      case 'watchers':
        watchers = msg.n || 0;
        visibleWatchers = msg.visible ?? watchers;
        updateIdle();
        void syncMonitor();
        break;
    }
  });
  onControlBinary((tag, data) => {
    if (tag === TAG_MIC) pushRemoteMic(data.slice().buffer);
    else if (tag === TAG_MIC_OPUS) {
      micDecoder ??= createOpusDecoder((pcm) => pushRemoteMic(pcm));
      micDecoder.push(data.slice());
    }
  });
  onControlOpen(() => {
    sendControl({ type: 'status', status: outputStatusNow() });
    sendControl({ type: 'ready' });
  });
  onOutputStatus((status) => {
    sendControl({ type: 'status', status });
    updateIdle();
  });
  connectControl();

  setInterval(() => void sendPreviews(), PREVIEW_MS);
  let lastThumbs = 0;
  setInterval(() => {
    if (performance.now() - lastThumbs < (visibleWatchers > 0 ? 1500 : 10_000) - 5) return;
    lastThumbs = performance.now();
    void sendThumbs();
  }, 500);
  setInterval(() => {
    if (watchers === 0) return;
    sendControl({ type: 'levels', levels: allChannelLevels(), channels: Object.keys(allChannelLevels()) });
  }, 100);
  setInterval(() => {
    sendControl({ type: 'sources', plugins: allPluginStatuses(), media: allMediaStatuses(), cams: remoteCamStatuses() });
    void syncMonitor();
  }, 1000);

  // A stream that was running before the backend restarted: pick it up again.
  try {
    const s = await fetch('/api/settings').then((r) => r.json());
    await rejoinIfLive({ micDeviceId: null, quality: s.quality || 1280 });
  } catch { /* nothing to rejoin */ }
  settled = true;
  updateIdle();
}
