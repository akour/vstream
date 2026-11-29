import { updateAudioRouting } from './audio';
import { activeHighlight, drawHighlight } from './highlight';
import { isControl, isEngine } from './mode';
import { remoteFrame, remoteVersion } from './remote';
import { drawScene, renderFrame } from './renderer';
import { peekCameras } from './media';
import { actions, findScene, getState, programScene } from './store';
import { thumbCanvases } from './thumbs';
import { CANVAS_H, CANVAS_W, FPS } from './types';

/**
 * One render loop draws every canvas:
 *  - the full-resolution program canvas (what goes to the stream; no placeholders)
 *  - any number of on-screen views: the program monitor, and the "target"
 *    scene beside it (the scene being edited, or the next scene in Control mode)
 *  - small thumbnails of every scene for the scenes list (every 1.5 s)
 *
 * In the studio window while the engine runs on the backend ('control' mode),
 * nothing is drawn here: the views show the engine's preview pictures.
 * The engine itself skips drawing while no window watches and nothing streams.
 *
 * The clock runs in a Web Worker because the browser throttles main-thread
 * timers and requestAnimationFrame when the tab is hidden, which would freeze
 * the live output.
 */

/**
 * The program is drawn at the stream's resolution: scenes are laid out on the
 * 1080×1920 canvas, but a 720p stream is drawn straight at 720×1280 (2/3 scale),
 * which is less than half the drawing work. That matters most on servers
 * without a GPU, where all drawing is done by one CPU core.
 */
export const programCanvas = document.createElement('canvas');
const programCtx = programCanvas.getContext('2d', { alpha: false })!;
let programLong = 1280;
/** Output quality as the long side (1280 = 720p, 1920 = 1080p): sizes the program canvas to match. */
export function setProgramHeight(long: number) {
  programLong = long;
  fitProgram();
}
/** Keeps the program canvas at the stream's size and the stage's shape (portrait or landscape). */
function fitProgram() {
  const scale = Math.min(1, programLong / Math.max(CANVAS_W, CANVAS_H));
  const w = Math.round((CANVAS_W * scale) / 2) * 2, h = Math.round((CANVAS_H * scale) / 2) * 2;
  if (programCanvas.width !== w || programCanvas.height !== h) { programCanvas.width = w; programCanvas.height = h; }
}
setProgramHeight(1280); // 720p unless a 1080p stream asks for more

const frameListeners = new Set<() => void>();
/** Called after every finished program frame (used by the stream output). */
export function onProgramFrame(fn: () => void) {
  frameListeners.add(fn);
  return () => {
    frameListeners.delete(fn);
  };
}

type ViewKind = 'target' | 'program';
const views = new Map<HTMLCanvasElement, ViewKind>();

/** Registers an on-screen canvas; returns an unregister function. */
export function attachView(canvas: HTMLCanvasElement, kind: ViewKind) {
  views.set(canvas, kind);
  return () => {
    views.delete(canvas);
  };
}

function sizeView(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  return w / CANVAS_W;
}

// ---- timing stats (shown in the Stream panel) ----
const gaps: number[] = [];
let lastTick = 0;
/** Render loop health over the last ~5 s: achieved fps, share of late ticks, worst gap. */
export function renderPerf() {
  if (!gaps.length) return { fps: 0, late: 0, worstMs: 0 };
  const total = gaps.reduce((a, b) => a + b, 0);
  return {
    fps: +((gaps.length * 1000) / total).toFixed(1),
    late: Math.round((gaps.filter((g) => g > 1000 / FPS * 1.5).length / gaps.length) * 100),
    worstMs: Math.round(Math.max(...gaps)),
  };
}

/** Engine only: set by the engine runtime (no windows open and nothing streaming → don't draw). */
let engineIdle = false;
export function setEngineIdle(idle: boolean) { engineIdle = idle; }

let drawnRemote = -1;
const drawnSize = new Map<HTMLCanvasElement, string>();
/** Control mode: show the engine's pictures (only redrawn when a new one arrived or the view resized). */
function drawRemoteViews(targetIsLive: boolean) {
  const v = remoteVersion();
  for (const [canvas, kind] of views) {
    if (!canvas.isConnected || canvas.clientWidth === 0) continue;
    sizeView(canvas);
    const size = `${canvas.width}x${canvas.height}`;
    if (v === drawnRemote && drawnSize.get(canvas) === size) continue;
    drawnSize.set(canvas, size);
    const img = remoteFrame(kind === 'program' || targetIsLive ? 'program' : 'edit');
    const ctx = canvas.getContext('2d', { alpha: false })!;
    ctx.fillStyle = '#0b0d14';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  }
  drawnRemote = v;
}

function tick() {
  fitProgram();
  const { project, transition } = getState();
  const now = performance.now();
  if (lastTick) {
    gaps.push(now - lastTick);
    if (gaps.length > FPS * 5) gaps.shift();
  }
  lastTick = now;
  let progress = 0;
  if (transition) {
    progress = (now - transition.start) / transition.durationMs;
    if (progress >= 1) {
      actions.finishTransition();
      lastTick = 0; // re-entry, not a real tick
      return tick();
    }
  }
  const live = programScene(project);
  // Studio mode: Preview shows the scene as edited, never the program picture.
  const editingLive = !transition && !project.studioMode && getState().targetSceneId === live.id;
  if (isControl()) {
    drawRemoteViews(editingLive);
    return;
  }
  if (isEngine() && engineIdle && !transition) {
    updateAudioRouting(now);
    return;
  }
  const programOpts = transition
    ? { transition: { t: transition, from: project.studioMode && project.programScene ? project.programScene : findScene(project, transition.fromId), to: findScene(project, transition.toId), progress } }
    : { scene: live };

  programCtx.setTransform(programCanvas.width / CANVAS_W, 0, 0, programCanvas.height / CANVAS_H, 0, 0);
  renderFrame(programCtx, { ...programOpts, placeholders: false });
  const hl = activeHighlight();
  if (hl) drawHighlight(programCtx, hl);
  programCtx.setTransform(1, 0, 0, 1, 0, 0);
  frameListeners.forEach((fn) => fn());
  updateAudioRouting(now);

  const editScene = findScene(project, getState().targetSceneId);
  for (const [canvas, kind] of views) {
    if (!canvas.isConnected || canvas.clientWidth === 0) continue;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    if (kind === 'program') {
      // Copy the finished program frame rather than drawing it twice.
      sizeView(canvas);
      ctx.drawImage(programCanvas, 0, 0, canvas.width, canvas.height);
    } else if (editingLive && editScene.id === live.id) {
      // Editing the live scene: reuse the program frame instead of drawing the
      // scene a second time, then add placeholders for sources without a picture.
      const scale = sizeView(canvas);
      ctx.drawImage(programCanvas, 0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      drawScene(ctx, editScene, true, 'missing');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      const scale = sizeView(canvas);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      renderFrame(ctx, { scene: editScene, placeholders: true });
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }

  // Scene thumbnails (window mode; the engine sends them in control mode).
  if (!isEngine() && ++thumbTick % (FPS * 1.5) === 0) {
    for (const [canvas, id] of thumbCanvases()) {
      if (!canvas.isConnected || canvas.clientWidth === 0) continue;
      const scene = project.scenes.find((sc) => sc.id === id);
      if (!scene) continue;
      const scale = sizeView(canvas);
      const ctx = canvas.getContext('2d', { alpha: false })!;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      peekCameras(() => renderFrame(ctx, { scene, placeholders: false }));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
  }
}
let thumbTick = FPS * 1.5 - 5; // first thumbnails right after start

const workerSrc = `let t; onmessage = (e) => { clearInterval(t); t = setInterval(() => postMessage(0), e.data); };`;
const clock = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })));
let lastRun = 0;
clock.onmessage = () => {
  // When the main thread was busy, the worker's ticks queue up and arrive in a
  // burst; rendering each would bunch frames together. Skip the extras.
  const t = performance.now();
  if (t - lastRun < (1000 / FPS) * 0.6) return;
  lastRun = t;
  try {
    tick();
  } catch (e) {
    console.error('Render error', e);
  }
};
clock.postMessage(1000 / FPS);
