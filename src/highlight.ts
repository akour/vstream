import { CANVAS_H, CANVAS_W } from './types';
import { textDir } from './renderer';

/**
 * "Show on stream": a chat message shown over the program for a few seconds.
 * The studio asks the backend, which tells every studio window and the engine;
 * whoever makes the stream draws it on top of the program picture.
 */

export interface Highlight { id: string; author: string; text: string; role: string; until: number }

let current: Highlight | null = null;
export function setHighlight(h: Highlight | null) { current = h; }
export const activeHighlight = (now = Date.now()) => (current && current.until > now ? current : null);

const ROLE_COLOR: Record<string, string> = { member: '#4ade80', mod: '#8fa9ff', host: '#f5b544' };
const hue = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) % 360; };

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > width && line) { lines.push(line); line = w; } else line = next;
    if (lines.length === maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

/** Draws the highlight card (stage units, at most 940 wide), easing in over its first 400 ms. */
export function drawHighlight(ctx: CanvasRenderingContext2D, h: Highlight, now = Date.now()) {
  const shownFor = 8000 - (h.until - now);
  const k = Math.min(1, Math.max(0, shownFor / 400));
  const out = Math.min(1, Math.max(0, (h.until - now) / 300));
  const a = Math.min(k, out);
  const w = Math.min(CANVAS_W - 140, 940), x = (CANVAS_W - w) / 2, y = CANVAS_W > CANVAS_H ? 60 : 170; // a banner, not the whole width in landscape
  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(CANVAS_W / 2, y + 90);
  ctx.scale(0.9 + 0.1 * k, 0.9 + 0.1 * k);
  ctx.translate(-CANVAS_W / 2, -(y + 90));
  ctx.font = '600 46px "Instrument Sans", Inter, Cairo, system-ui, sans-serif';
  const lines = wrap(ctx, h.text, w - 210, 3);
  const hgt = Math.max(180, 110 + lines.length * 56);
  ctx.fillStyle = 'rgba(12,14,22,0.93)';
  ctx.strokeStyle = '#F5B544';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.roundRect(x, y, w, hgt, 36);
  ctx.fill();
  ctx.stroke();
  const hu = hue(h.author);
  ctx.fillStyle = `hsl(${hu} 45% 32%)`;
  ctx.beginPath();
  ctx.arc(x + 90, y + hgt / 2, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `hsl(${hu} 85% 90%)`;
  ctx.font = '800 40px Archivo, Inter, Cairo, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const ini = (h.author.replace(/[^\p{L}\p{N} ]/gu, ' ').split(' ').filter(Boolean).map((p) => p[0]).join('').slice(0, 2) || '?').toUpperCase();
  ctx.fillText(ini, x + 90, y + hgt / 2 + 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ROLE_COLOR[h.role] ?? '#F5B544';
  ctx.font = '800 34px Archivo, Inter, Cairo, system-ui, sans-serif';
  ctx.direction = textDir(h.author);
  ctx.fillText(h.author, x + 170, y + 70);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '600 46px "Instrument Sans", Inter, Cairo, system-ui, sans-serif';
  lines.forEach((l, i) => { ctx.direction = textDir(l); ctx.fillText(l, x + 170, y + 128 + i * 56); });
  ctx.restore();
}
