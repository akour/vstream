import type { GameLayer } from './types';

/**
 * Paint Clash, studio side: keeps the arena the backend simulates (tiles +
 * ball positions at 30 Hz) and draws it into a game layer. Ball positions are
 * interpolated slightly behind the newest frame, so motion stays smooth even
 * when frames arrive unevenly.
 */

export interface PaintPlayer { slot: number; name: string; emoji: string; color: string; bot: boolean }
export interface PaintRank extends PaintPlayer { pct: number }
export interface PaintSettings { roundSeconds: number; resultsSeconds: number; autoNext: boolean; bots: number; boostCooldownSeconds: number }
export interface PaintLeader { name: string; emoji: string; wins: number; paint: number; rounds: number; best: number }
export interface PaintState {
  phase: 'idle' | 'playing' | 'results';
  round: number;
  serverNow: number;
  endsAt: number;
  cols: number;
  rows: number;
  players: PaintPlayer[];
  ranking: PaintRank[];
  result: { winner: PaintRank | null; ranking: PaintRank[]; players: number } | null;
  leaderboard: PaintLeader[];
  fullLeaderboard: PaintLeader[];
  settings: PaintSettings;
  humans: number;
  joined: number;
  testPlayers: number;
}

const RADIUS = 0.85;
const TILE_PX = 44; // resolution of the cached tile canvas (≈ on-screen size at 1080 wide)
const DELAY_MS = 80; // draw this far behind the newest frame

let state: PaintState | null = null;
let offset = 0; // server clock - local clock
const players = new Map<number, PaintPlayer>();
let cols = 24, rows = 36;
let grid = new Uint8Array(cols * rows);
type Frame = { t: number; balls: Map<number, [number, number, number]> };
let frames: Frame[] = [];

// Cached tile layer (redrawn only where tiles change).
let tiles: HTMLCanvasElement | null = null;
let tctx: CanvasRenderingContext2D | null = null;

export const paintState = () => state;

export function onPaintState(s: PaintState) {
  state = s;
  offset = s.serverNow - Date.now();
  let added = false;
  for (const p of [...s.players, ...(s.result?.ranking ?? [])]) {
    const old = players.get(p.slot);
    if (!old || old.color !== p.color) added = true;
    players.set(p.slot, { slot: p.slot, name: p.name, emoji: p.emoji, color: p.color, bot: p.bot });
  }
  if (added && tiles) redrawAllTiles(); // tiles painted before we knew their color
  if (s.cols !== cols || s.rows !== rows) {
    cols = s.cols;
    rows = s.rows;
    grid = new Uint8Array(cols * rows);
    tiles = null;
  }
}

export function onPaintGrid(g: number[]) {
  grid = Uint8Array.from(g);
  if (tiles) redrawAllTiles();
}

export function onPaintFrame(f: { t: number; b: [number, number, number, number][]; d: number[] }) {
  for (let i = 0; i < f.d.length; i += 2) {
    grid[f.d[i]] = f.d[i + 1];
    if (tctx) drawTile(f.d[i]);
  }
  const balls = new Map<number, [number, number, number]>();
  for (const [slot, x, y, boost] of f.b) balls.set(slot, [x, y, boost]);
  frames.push({ t: f.t, balls });
  if (frames.length > 12) frames = frames.slice(-12);
}

// ---- tiles ----
function ensureTiles() {
  if (tiles) return;
  tiles = document.createElement('canvas');
  tiles.width = cols * TILE_PX;
  tiles.height = rows * TILE_PX;
  tctx = tiles.getContext('2d')!;
  redrawAllTiles();
}
function redrawAllTiles() {
  tctx!.clearRect(0, 0, tiles!.width, tiles!.height);
  for (let i = 0; i < grid.length; i++) drawTile(i);
}
function drawTile(i: number) {
  const c = tctx!;
  const x = (i % cols) * TILE_PX, y = Math.floor(i / cols) * TILE_PX;
  c.clearRect(x, y, TILE_PX, TILE_PX);
  const owner = grid[i];
  c.fillStyle = owner ? players.get(owner)?.color ?? '#888' : 'rgba(255,255,255,0.05)';
  c.beginPath();
  c.roundRect(x + 2, y + 2, TILE_PX - 4, TILE_PX - 4, 8);
  c.fill();
}

// ---- interpolation ----
function ballsAt(t: number) {
  if (!frames.length) return new Map<number, [number, number, number]>();
  let a = frames[0], b = frames[frames.length - 1];
  for (let i = frames.length - 1; i > 0; i--) {
    if (frames[i - 1].t <= t) { a = frames[i - 1]; b = frames[i]; break; }
  }
  if (t >= b.t) return b.balls;
  const k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1;
  const out = new Map<number, [number, number, number]>();
  for (const [slot, pb] of b.balls) {
    const pa = a.balls.get(slot);
    out.set(slot, pa ? [pa[0] + (pb[0] - pa[0]) * k, pa[1] + (pb[1] - pa[1]) * k, pb[2]] : pb);
  }
  return out;
}

// ---- drawing ----
const FONT = 'Inter, "Segoe UI", system-ui, sans-serif';
const EMOJI_FONT = '"Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif';

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, text: string, bg: string, fg = '#fff', align: 'left' | 'center' | 'right' = 'left') {
  ctx.font = `800 ${h * 0.5}px ${FONT}`;
  const w = ctx.measureText(text).width + h * 0.9;
  const left = align === 'left' ? x : align === 'center' ? x - w / 2 : x - w;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(left, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(text, left + w / 2, y + h / 2 + h * 0.03);
  return w;
}

function face(p: PaintPlayer | undefined) {
  return p?.emoji || (p?.name?.trim()[0] ?? '?').toUpperCase();
}

function drawBall(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, p: PaintPlayer | undefined, boost: boolean, k: number) {
  ctx.save();
  if (boost) {
    ctx.shadowColor = p?.color ?? '#fff';
    ctx.shadowBlur = r * 1.2;
  }
  ctx.fillStyle = p?.color ?? '#999';
  ctx.beginPath();
  ctx.arc(x, y, r * (boost ? 1.12 : 1), 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(2, r * 0.13);
  ctx.strokeStyle = boost ? '#fff' : 'rgba(255,255,255,0.85)';
  ctx.stroke();
  const f = face(p);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = p?.emoji ? `${r * 1.15}px ${EMOJI_FONT}` : `900 ${r * 1.1}px ${FONT}`;
  ctx.fillStyle = '#fff';
  ctx.fillText(f, x, y + r * 0.06);
  // Name tag.
  if (p) {
    const h = 26 * k;
    ctx.font = `800 ${h * 0.62}px ${FONT}`;
    const label = p.name.length > 14 ? `${p.name.slice(0, 13)}…` : p.name;
    const w = ctx.measureText(label).width + h * 0.7;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y + r + 4 * k, w, h, h / 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(label, x, y + r + 4 * k + h / 2 + 1);
  }
  ctx.restore();
}

/** Draws the game into the layer's rectangle (canvas units). */
export function drawPaint(ctx: CanvasRenderingContext2D, l: GameLayer) {
  ensureTiles();
  const k = l.w / 1080;
  const now = Date.now() + offset;
  const s = state;
  ctx.save();
  ctx.beginPath();
  ctx.rect(l.x, l.y, l.w, l.h);
  ctx.clip();
  ctx.fillStyle = l.background || '#0d1022';
  ctx.fillRect(l.x, l.y, l.w, l.h);

  // Layout: HUD on top, arena, call-to-action at the bottom.
  const hudH = l.h * 0.11, footH = l.h * 0.075, pad = 30 * k;
  const availW = l.w - pad * 2, availH = l.h - hudH - footH - pad;
  const tile = Math.min(availW / cols, availH / rows);
  const aw = tile * cols, ah = tile * rows;
  const ax = l.x + (l.w - aw) / 2, ay = l.y + hudH + (availH - ah) / 2;

  // Arena.
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  ctx.beginPath();
  ctx.roundRect(ax - 8 * k, ay - 8 * k, aw + 16 * k, ah + 16 * k, 22 * k);
  ctx.fill();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(tiles!, ax, ay, aw, ah);

  if (s && s.phase !== 'idle') {
    const balls = ballsAt(now - DELAY_MS);
    for (const [slot, [x, y, boost]] of balls) drawBall(ctx, ax + x * tile, ay + y * tile, RADIUS * tile, players.get(slot), !!boost, k);
  }

  // HUD.
  const top = l.y + 26 * k;
  pill(ctx, l.x + pad, top, 54 * k, '🎨 PAINT CLASH', 'rgba(255,255,255,0.12)');
  if (s && s.phase !== 'idle') {
    const left = Math.max(0, Math.ceil((s.endsAt - now) / 1000));
    const label = s.phase === 'playing' ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'ROUND OVER';
    pill(ctx, l.x + l.w - pad, top, 54 * k, label, s.phase === 'playing' && left <= 10 ? '#ef4444' : '#ffffff', s.phase === 'playing' && left <= 10 ? '#fff' : '#0d1022', 'right');
    // Top 3 right now.
    let x = l.x + pad;
    const chipY = top + 70 * k, chipH = 46 * k;
    for (const [i, r] of (s.phase === 'playing' ? s.ranking : s.result?.ranking ?? []).slice(0, 3).entries()) {
      const name = r.name.length > 10 ? `${r.name.slice(0, 9)}…` : r.name;
      x += pill(ctx, x, chipY, chipH, `${['🥇', '🥈', '🥉'][i]} ${r.emoji || ''} ${name} ${r.pct}%`, r.color + 'cc') + 12 * k;
      if (x > l.x + l.w - 200 * k) break;
    }
  }

  // Call to action.
  const fy = l.y + l.h - footH + 6 * k;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = `900 ${42 * k}px ${FONT}`;
  ctx.fillText('Send any emoji in chat to JOIN', l.x + l.w / 2, fy + 20 * k);
  ctx.font = `700 ${32 * k}px ${FONT}`;
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('Chat again to ⚡ BOOST · most paint wins', l.x + l.w / 2, fy + 66 * k);

  // Results / idle cards.
  if (!s || s.phase === 'idle') card(ctx, l, k, ['🎨', 'PAINT CLASH', 'Starting soon!', 'Send an emoji in chat to get your own ball'], null);
  else if (s.phase === 'results' && s.result) {
    const w = s.result.winner;
    const left = Math.max(0, Math.ceil((s.endsAt - now) / 1000));
    const lines = w
      ? ['👑', `${w.emoji ? `${w.emoji} ` : ''}${w.name}`, `painted ${w.pct}% of the arena`, s.settings.autoNext ? `Next round in ${left}s` : 'Round over']
      : ['🎨', 'Round over', 'Nobody painted anything', ''];
    card(ctx, l, k, lines, s.result.ranking.slice(1, 5));
  }
  ctx.restore();
}

function card(ctx: CanvasRenderingContext2D, l: GameLayer, k: number, [icon, title, sub, foot]: string[], rest: PaintRank[] | null) {
  const w = l.w * 0.84, h = (rest?.length ? 760 : 560) * k;
  const x = l.x + (l.w - w) / 2, y = l.y + (l.h - h) / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(10,12,28,0.9)';
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.lineWidth = 3 * k;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 40 * k);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cx = x + w / 2;
  ctx.font = `${120 * k}px ${EMOJI_FONT}`;
  ctx.fillText(icon, cx, y + 120 * k);
  ctx.fillStyle = '#fff';
  ctx.font = `900 ${76 * k}px ${FONT}`;
  ctx.fillText(title.length > 18 ? `${title.slice(0, 17)}…` : title, cx, y + 250 * k, w - 60 * k);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.font = `700 ${42 * k}px ${FONT}`;
  ctx.fillText(sub, cx, y + 330 * k, w - 60 * k);
  let ry = y + 400 * k;
  for (const r of rest ?? []) {
    ctx.fillStyle = r.color + '55';
    ctx.beginPath();
    ctx.roundRect(x + 50 * k, ry, w - 100 * k, 64 * k, 18 * k);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${36 * k}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(`${r.emoji || '●'}  ${r.name.length > 16 ? `${r.name.slice(0, 15)}…` : r.name}`, x + 80 * k, ry + 33 * k);
    ctx.textAlign = 'right';
    ctx.fillText(`${r.pct}%`, x + w - 80 * k, ry + 33 * k);
    ctx.textAlign = 'center';
    ry += 76 * k;
  }
  if (foot) {
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = `700 ${34 * k}px ${FONT}`;
    ctx.fillText(foot, cx, y + h - 50 * k);
  }
  ctx.restore();
}
