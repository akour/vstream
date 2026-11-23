import { allChannelLevels, captureMonitorMix, pushRemoteMic, startAudio } from './audio';
import './games'; // game state (cards, highlights) for drawing
import { TAG_EDIT, TAG_MIC, TAG_MONITOR, TAG_PROGRAM, TAG_THUMB, connectControl, onControl, onControlBinary, onControlOpen, sendControl, sendControlBinary } from './control';
import { programCanvas, setEngineIdle } from './engine';
import { allMediaStatuses, reloadMedia, setMediaPaused, startMediaSync } from './mediaSources';
import { BUSY_STATES, onOutputStatus, outputStatusNow, rejoinIfLive, startOutput, stopOutput } from './output';
import { allPluginStatuses, reloadPlugin, setPluginsPaused, startPluginSync } from './plugins';
import { renderFrame } from './renderer';
import { findScene, getState, loadProject, setState } from './store';

/**
 * The vStream engine: this page, run by the backend in a hidden browser.
 * It draws the program, mixes the audio and streams; studio windows control
 * it over the control channel and see its pictures.
 */

const PREVIEW_W = 360;
const PREVIEW_H = 640;
const PREVIEW_MS = 100; // 10 pictures a second for the studio windows

let watchers = 0;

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
  const c = new OffscreenCanvas(PREVIEW_W, PREVIEW_H);
  const ctx = c.getContext('2d', { alpha: false })!;
  return { c, ctx };
}
const program = makePreview();
const edit = makePreview();
let encoding = false;

async function sendPreviews() {
  if (encoding || watchers === 0) return;
  encoding = true;
  try {
    const { project, transition } = getState();
    program.ctx.drawImage(programCanvas, 0, 0, PREVIEW_W, PREVIEW_H);
    const jobs: Promise<void>[] = [
      program.c.convertToBlob({ type: 'image/jpeg', quality: 0.72 }).then(async (b) => { sendControlBinary(TAG_PROGRAM, await b.arrayBuffer(), 512 * 1024); }),
    ];
    // The scene a window is editing, when it isn't the one on air.
    const editSceneId = getState().targetSceneId;
    if (editSceneId && editSceneId !== project.liveSceneId && !transition) {
      const scene = findScene(project, editSceneId);
      if (scene.id === editSceneId) {
        edit.ctx.setTransform(PREVIEW_W / 1080, 0, 0, PREVIEW_H / 1920, 0, 0);
        renderFrame(edit.ctx as unknown as CanvasRenderingContext2D, { scene, placeholders: true });
        edit.ctx.setTransform(1, 0, 0, 1, 0, 0);
        jobs.push(edit.c.convertToBlob({ type: 'image/jpeg', quality: 0.72 }).then(async (b) => { sendControlBinary(TAG_EDIT, await b.arrayBuffer(), 512 * 1024); }));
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
  thumbing = true;
  try {
    for (const scene of getState().project.scenes) {
      thumbCtx.setTransform(108 / 1080, 0, 0, 192 / 1920, 0, 0);
      renderFrame(thumbCtx as unknown as CanvasRenderingContext2D, { scene, placeholders: false });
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

let stopMonitor: (() => void) | null = null;
function syncMonitor() {
  if (watchers > 0 && !stopMonitor) {
    try {
      stopMonitor = captureMonitorMix((pcm) => sendControlBinary(TAG_MONITOR, pcm, 256 * 1024));
    } catch { /* audio not started yet: retried on the next change */ }
  } else if (watchers === 0 && stopMonitor) {
    stopMonitor();
    stopMonitor = null;
  }
}

export async function runEngine() {
  document.title = 'vStream engine';
  await loadProject();
  startPluginSync();
  startMediaSync();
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
        updateIdle();
        syncMonitor();
        break;
    }
  });
  onControlBinary((tag, data) => {
    if (tag === TAG_MIC) pushRemoteMic(data.slice().buffer);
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
  setInterval(() => void sendThumbs(), 1500);
  setInterval(() => {
    if (watchers === 0) return;
    sendControl({ type: 'levels', levels: allChannelLevels(), channels: Object.keys(allChannelLevels()) });
  }, 100);
  setInterval(() => {
    sendControl({ type: 'sources', plugins: allPluginStatuses(), media: allMediaStatuses() });
    syncMonitor();
  }, 1000);

  // A stream that was running before the backend restarted: pick it up again.
  try {
    const s = await fetch('/api/settings').then((r) => r.json());
    await rejoinIfLive({ micDeviceId: null, quality: s.quality || 1280 });
  } catch { /* nothing to rejoin */ }
  settled = true;
  updateIdle();
}
