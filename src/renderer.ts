import { cameraError, cameraVideo, image, screenVideo } from './media';
import { DEV_PREFIX, remoteCameraText, remoteCameraVideo } from './remoteCam';
import { isEngine } from './mode';
import { mediaFrame, mediaStatus } from './mediaSources';
import { pluginFrame, pluginStatus } from './plugins';
import { drawCards } from './cards';
import { CANVAS_H, CANVAS_W, type ActiveTransition, type Fit, type Layer, type Scene, type TextLayer } from './types';

type Source = HTMLVideoElement | HTMLImageElement;

const size = (s: Source) =>
  s instanceof HTMLVideoElement ? [s.videoWidth, s.videoHeight] : [s.naturalWidth, s.naturalHeight];

function drawFitted(ctx: CanvasRenderingContext2D, src: Source, l: Layer, fit: Fit, mirror = false) {
  const [sw, sh] = size(src);
  if (!sw || !sh) return;
  ctx.save();
  if (mirror) {
    ctx.translate(l.x * 2 + l.w, 0);
    ctx.scale(-1, 1);
  }
  if (fit === 'stretch') {
    ctx.drawImage(src, l.x, l.y, l.w, l.h);
  } else if (fit === 'cover') {
    const scale = Math.max(l.w / sw, l.h / sh);
    const cw = l.w / scale;
    const ch = l.h / scale;
    ctx.drawImage(src, (sw - cw) / 2, (sh - ch) / 2, cw, ch, l.x, l.y, l.w, l.h);
  } else {
    const scale = Math.min(l.w / sw, l.h / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    ctx.drawImage(src, l.x + (l.w - dw) / 2, l.y + (l.h - dh) / 2, dw, dh);
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

/** Arabic lines read right to left (so "!" and "؟" land on the correct side); the bundled Cairo font covers Arabic letters. */
export const textDir = (t: string): CanvasDirection => (/^[^\p{L}]*\p{Script=Arabic}/u.test(t) ? 'rtl' : 'ltr');

function drawText(ctx: CanvasRenderingContext2D, l: TextLayer) {
  if (l.backgroundOn) {
    ctx.fillStyle = l.background;
    roundRect(ctx, l.x, l.y, l.w, l.h, l.radius);
    ctx.fill();
  }
  ctx.save();
  roundRect(ctx, l.x, l.y, l.w, l.h, l.backgroundOn ? l.radius : 0);
  ctx.clip();
  ctx.font = `${l.fontWeight} ${l.fontSize}px ${l.fontFamily}, Cairo`;
  ctx.fillStyle = l.color;
  ctx.textAlign = l.align;
  ctx.textBaseline = 'middle';
  if (l.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = l.fontSize * 0.15;
    ctx.shadowOffsetY = l.fontSize * 0.05;
  }
  const inner = l.w - l.padding * 2;
  const lines = wrapLines(ctx, l.text, inner);
  const lh = l.fontSize * 1.2;
  const top = l.y + l.h / 2 - ((lines.length - 1) * lh) / 2;
  const x = l.align === 'left' ? l.x + l.padding : l.align === 'right' ? l.x + l.w - l.padding : l.x + l.w / 2;
  lines.forEach((line, i) => { ctx.direction = textDir(line); ctx.fillText(line, x, top + i * lh); });
  ctx.restore();
}

function placeholder(ctx: CanvasRenderingContext2D, l: Layer, label: string) {
  ctx.save();
  ctx.fillStyle = 'rgba(80, 90, 120, 0.35)';
  ctx.fillRect(l.x, l.y, l.w, l.h);
  ctx.strokeStyle = 'rgba(180, 190, 230, 0.7)';
  ctx.lineWidth = 4;
  ctx.setLineDash([16, 12]);
  ctx.strokeRect(l.x + 2, l.y + 2, l.w - 4, l.h - 4);
  ctx.fillStyle = 'rgba(230, 235, 255, 0.9)';
  ctx.font = '600 42px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, l.x + l.w / 2, l.y + l.h / 2, l.w - 40);
  ctx.restore();
}

type Mode = 'all' | 'missing';
/** 'missing': draw only placeholders for sources without a picture (used over a copied program frame). */
function drawLayer(ctx: CanvasRenderingContext2D, l: Layer, placeholders: boolean, mode: Mode = 'all') {
  const draw = mode === 'all';
  ctx.save();
  ctx.globalAlpha *= l.opacity;
  switch (l.type) {
    case 'camera': {
      // "dev:<id>": another device's camera (a phone) sent to the engine over WebRTC.
      const remote = l.deviceId.startsWith(DEV_PREFIX) ? l.deviceId.slice(DEV_PREFIX.length) : null;
      const v = remote ? (isEngine() ? remoteCameraVideo(remote, l.facing) : null) : cameraVideo(l.deviceId);
      if (v) { if (draw) drawFitted(ctx, v, l, l.fit, l.mirror); }
      else if (placeholders) placeholder(ctx, l, remote ? (isEngine() ? remoteCameraText(remote) : 'Phone cameras need the vStream engine (Settings → Stream)') : cameraError(l.deviceId) ?? 'Starting camera…');
      break;
    }
    case 'screen': {
      const v = screenVideo(l.id);
      if (v) { if (draw) drawFitted(ctx, v, l, l.fit); }
      else if (placeholders) placeholder(ctx, l, 'Select layer → Share screen');
      break;
    }
    case 'image': {
      const img = image(l.src);
      if (img) { if (draw) drawFitted(ctx, img, l, l.fit); }
      else if (placeholders) placeholder(ctx, l, l.src ? 'Loading image…' : 'Choose an image');
      break;
    }
    case 'text':
      if (draw) drawText(ctx, l);
      break;
    case 'media': {
      const v = mediaFrame(l.id);
      if (v) { if (draw) drawFitted(ctx, v, l, l.fit); }
      else if (placeholders) {
        const st = mediaStatus(l.id);
        const label = !l.url && !l.file ? 'Paste a link or choose a video'
          : st.state === 'error' ? `Media: ${st.error}` : st.state === 'ended' ? 'Video ended' : 'Loading video…';
        placeholder(ctx, l, label);
      }
      break;
    }
    case 'game':
      if (draw) drawCards(ctx, l);
      break;
    case 'plugin': {
      const frame = pluginFrame(l.id);
      if (frame) { if (draw) ctx.drawImage(frame, l.x, l.y, l.w, l.h); }
      else if (placeholders) {
        const st = pluginStatus(l.id);
        const label = !l.pluginId && !l.url ? 'Choose a plugin' : st.state === 'error' ? `Plugin error: ${st.error}` : 'Loading plugin…';
        placeholder(ctx, l, label);
      }
      break;
    }
  }
  ctx.restore();
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene | undefined, placeholders: boolean, mode: Mode = 'all') {
  if (!scene) return;
  for (const l of scene.layers) if (l.visible) drawLayer(ctx, l, placeholders, mode);
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

/** Renders a full frame in canvas units (1080×1920); the caller sets the scale. */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  opts: { scene?: Scene; transition?: { t: ActiveTransition; from?: Scene; to?: Scene; progress: number }; placeholders: boolean },
) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  const tr = opts.transition;
  if (!tr) {
    drawScene(ctx, opts.scene, opts.placeholders);
    return;
  }
  const p = ease(Math.min(1, Math.max(0, tr.progress)));
  if (tr.t.kind === 'fade') {
    ctx.save();
    drawScene(ctx, tr.from, opts.placeholders);
    ctx.globalAlpha = p; // over a fully drawn "from": result = p·to + (1−p)·from
    drawScene(ctx, tr.to, opts.placeholders);
    ctx.restore();
  } else {
    // slide: the next scene pushes the current one up (a natural vertical swipe)
    ctx.save();
    ctx.translate(0, -CANVAS_H * p);
    drawScene(ctx, tr.from, opts.placeholders);
    ctx.translate(0, CANVAS_H);
    drawScene(ctx, tr.to, opts.placeholders);
    ctx.restore();
  }
}
