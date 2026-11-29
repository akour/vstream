import type { GameLayer } from './types';

/**
 * Fan Cards, studio side: draws the card machine, the card being printed
 * (slides out of the slot, flips, reveals its rarity) and the wall of recent
 * pulls. Timing comes from the backend (startedAt/endsAt), so every studio
 * window shows the same moment.
 */

export interface FanCard {
  no: number;
  name: string;
  authorId: string;
  photo: string;
  /** From the YouTube chat badges: a special frame and label. */
  role?: 'host' | 'mod' | 'member' | '';
  rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
  title: string;
  stats: Record<string, number>;
  at: number;
}
export interface CardsState {
  running: boolean;
  serverNow: number;
  current: { card: FanCard; startedAt: number; endsAt: number } | null;
  queue: string[];
  waiting: number;
  recent: FanCard[];
  best: FanCard[];
  count: number;
  viewers: number;
  settings: { cooldownMinutes: number; printSeconds: number };
  testPlayers: number;
  /** The games' language: the card labels and the machine's text follow it. */
  lang?: 'en' | 'ar';
}

export const RARITY: Record<FanCard['rarity'], { label: string; color: string }> = {
  common: { label: 'COMMON', color: '#9aa4b2' },
  uncommon: { label: 'UNCOMMON', color: '#4ade80' },
  rare: { label: 'RARE', color: '#38bdf8' },
  epic: { label: 'EPIC', color: '#c084fc' },
  legendary: { label: 'LEGENDARY', color: '#fbbf24' },
  mythic: { label: 'MYTHIC', color: '#ff4d6d' },
};

let state: CardsState | null = null;
let offset = 0;
export function onCardsState(s: CardsState) {
  state = s;
  offset = s.serverNow - Date.now();
  if (s.lang === 'ar') void arabicFont?.load().catch(() => {});
}

// Arabic letters come from the bundled Cairo font (served with the overlays); Latin keeps the usual font.
const arabicFont = typeof FontFace === 'undefined' ? null : new FontFace('Cairo', 'url(/plugins/fonts/cairo-arabic.woff2)', {
  weight: '200 1000', unicodeRange: 'U+0600-06FF, U+0750-077F, U+08A0-08FF, U+200C-200F, U+FB50-FDFF, U+FE70-FEFF',
});
if (arabicFont) { document.fonts.add(arabicFont); void arabicFont.load().catch(() => {}); } // small, local: ready for any Arabic text (cards, chat highlights, text layers)
const isAr = () => state?.lang === 'ar';
/** Everything the machine and the cards say, in the games' language. */
const TEXT = {
  en: {
    rarity: { common: 'COMMON', uncommon: 'UNCOMMON', rare: 'RARE', epic: 'EPIC', legendary: 'LEGENDARY', mythic: 'MYTHIC' },
    role: { member: '★ MEMBER', mod: '◆ MOD', host: '♛ HOST' },
    stats: { AURA: 'AURA', LUCK: 'LUCK', HYPE: 'HYPE' } as Record<string, string>,
    back: 'FAN CARD', machine: '⭐ FAN CARDS', printed: (n: number) => `${n} printed`, typeAny: '💬 Type anything to get your card',
    waiting: 'Waiting for chat… say hi to get your card!', upNext: (names: string) => `Up next: ${names}`,
  },
  ar: {
    rarity: { common: 'عادية', uncommon: 'غير شائعة', rare: 'نادرة', epic: 'ملحمية', legendary: 'أسطورية', mythic: 'خرافية' },
    role: { member: '★ عضو', mod: '◆ مشرف', host: '♛ المضيف' },
    stats: { AURA: 'هالة', LUCK: 'حظ', HYPE: 'حماس' } as Record<string, string>,
    back: 'بطاقة معجب', machine: '⭐ بطاقات المعجبين', printed: (n: number) => `طُبعت ${n}`, typeAny: '💬 اكتب أي شيء لتحصل على بطاقتك',
    waiting: 'بانتظار الشات… سلّم لتحصل على بطاقتك!', upNext: (names: string) => `التالي: ${names}`,
  },
};
const tx = () => TEXT[isAr() ? 'ar' : 'en'];

// ---- profile pictures (through the backend, so the canvas stays exportable) ----
const pics = new Map<string, HTMLImageElement>();
function picture(url: string) {
  if (!url) return null;
  let img = pics.get(url);
  if (!img) {
    img = new Image();
    img.src = `/api/avatar?u=${encodeURIComponent(url.replace(/=s\d+(-)/, '=s288$1'))}`;
    pics.set(url, img);
    if (pics.size > 300) pics.delete(pics.keys().next().value!);
  }
  return img.complete && img.naturalWidth ? img : null;
}

export const ROLE: Record<'host' | 'mod' | 'member', { label: string; color: string }> = {
  member: { label: '★ MEMBER', color: '#2ba640' },
  mod: { label: '◆ MOD', color: '#5e84f1' },
  host: { label: '♛ HOST', color: '#ff3b5c' },
};

const FONT = 'Inter, "Segoe UI", Cairo, system-ui, sans-serif';
const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v * f)));
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

function avatar(ctx: CanvasRenderingContext2D, card: FanCard, x: number, y: number, w: number, h: number, r: number) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.clip();
  const img = picture(card.photo);
  if (img) {
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    ctx.drawImage(img, x + (w - img.naturalWidth * s) / 2, y + (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
  } else {
    const hh = hue(card.name);
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, `hsl(${hh} 70% 55%)`);
    g.addColorStop(1, `hsl(${(hh + 50) % 360} 70% 35%)`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = `900 ${h * 0.5}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((card.name.replace(/^@/, '').trim()[0] ?? '?').toUpperCase(), x + w / 2, y + h / 2 + h * 0.03);
  }
  ctx.restore();
}

// Cards are drawn once into an offscreen canvas (with their glow) and reused every frame;
// only the holo shine is animated live. Keeps the render loop at a steady 30 fps.
const cache = new Map<string, HTMLCanvasElement>();
const GLOW = 0.16; // glow padding, as a fraction of the card width

function cardImage(card: FanCard, w: number, glow: boolean) {
  const pic = !!picture(card.photo);
  const key = `${card.no}|${Math.round(w)}|${glow ? 1 : 0}|${pic ? 1 : 0}`;
  let c = cache.get(key);
  if (!c) {
    const pad = glow ? Math.round(w * GLOW) : 0;
    c = document.createElement('canvas');
    c.width = Math.ceil(w + pad * 2);
    c.height = Math.ceil(w * 1.4 + pad * 2);
    const g = c.getContext('2d')!;
    if (glow) {
      g.shadowColor = RARITY[card.rarity].color;
      g.shadowBlur = w * 0.08;
    }
    paintCardFront(g, card, pad, pad, w, 0);
    cache.set(key, c);
    if (cache.size > 60) cache.delete(cache.keys().next().value!);
  }
  return c;
}

/** The front of a card at (x, y), w wide (height = 1.4 w). glow: rarity-colored halo around it. */
export function drawCardFront(ctx: CanvasRenderingContext2D, card: FanCard, x: number, y: number, w: number, time: number, glow = false) {
  const img = cardImage(card, w, glow);
  const pad = glow ? Math.round(w * GLOW) : 0;
  ctx.drawImage(img, x - pad, y - pad);
  if (['epic', 'legendary', 'mythic'].includes(card.rarity)) { // holo shine
    const h = w * 1.4;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, w * 0.06);
    ctx.clip();
    const p = ((time / 1800) % 1) * 2.4 - 0.7;
    const sx = x + p * w;
    const sg = ctx.createLinearGradient(sx - w * 0.3, y, sx + w * 0.3, y + h * 0.4);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, 'rgba(255,255,255,0.22)');
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
}

function paintCardFront(ctx: CanvasRenderingContext2D, card: FanCard, x: number, y: number, w: number, time: number) {
  const h = w * 1.4, r = RARITY[card.rarity], u = w / 100;
  const color = card.rarity === 'mythic' ? `hsl(${(time / 8) % 360} 90% 60%)` : r.color;
  ctx.save();
  // Frame.
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, card.rarity === 'mythic' ? color : shade(r.color, 1.15));
  g.addColorStop(1, card.rarity === 'mythic' ? `hsl(${(time / 8 + 120) % 360} 90% 50%)` : shade(r.color, 0.55));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6 * u);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#12131c';
  ctx.beginPath();
  ctx.roundRect(x + 3.5 * u, y + 3.5 * u, w - 7 * u, h - 7 * u, 4 * u);
  ctx.fill();
  const role = card.role ? ROLE[card.role] : null;
  if (role) { // members, mods and the host: an outer ring in their colour
    ctx.strokeStyle = role.color;
    ctx.lineWidth = 2.6 * u;
    ctx.beginPath();
    ctx.roundRect(x + 1.3 * u, y + 1.3 * u, w - 2.6 * u, h - 2.6 * u, 5.4 * u);
    ctx.stroke();
  }
  // Header (mirrored in Arabic: the rarity on the right).
  const ar = isAr();
  ctx.direction = ar ? 'rtl' : 'ltr';
  ctx.textBaseline = 'middle';
  ctx.font = `900 ${5.2 * u}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = ar ? 'right' : 'left';
  ctx.fillText(tx().rarity[card.rarity], ar ? x + w - 8 * u : x + 8 * u, y + 10 * u);
  ctx.textAlign = ar ? 'left' : 'right';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillText(`#${String(card.no).padStart(4, '0')}`, ar ? x + 8 * u : x + w - 8 * u, y + 10 * u);
  // Picture.
  const pw = w - 26 * u;
  avatar(ctx, card, x + 13 * u, y + 16 * u, pw, pw, 3 * u);
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.8 * u;
  ctx.beginPath();
  ctx.roundRect(x + 13 * u, y + 16 * u, pw, pw, 3 * u);
  ctx.stroke();
  if (role) { // label on the picture's top-left corner
    ctx.font = `900 ${4.6 * u}px ${FONT}`;
    const label = tx().role[card.role as 'host' | 'mod' | 'member'];
    const lw = ctx.measureText(label).width + 6 * u;
    ctx.fillStyle = role.color;
    ctx.beginPath();
    ctx.roundRect(x + 15.5 * u, y + 18.5 * u, lw, 7.4 * u, 3.7 * u);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + 18.5 * u, y + 22.4 * u);
  }
  // Name + title.
  let ty = y + 16 * u + pw + 9 * u;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  ctx.font = `900 ${8.4 * u}px ${FONT}`;
  ctx.fillText(short(card.name, 18), x + w / 2, ty, w - 12 * u);
  ty += 8 * u;
  ctx.fillStyle = color;
  ctx.font = `italic 700 ${5.2 * u}px ${FONT}`;
  ctx.fillText(card.title, x + w / 2, ty, w - 12 * u);
  // Stats.
  ty += 8.5 * u;
  for (const [k, v] of Object.entries(card.stats)) {
    // Arabic: the label on the right, the bar fills from the right, the number on the left.
    ctx.textAlign = ar ? 'right' : 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = `800 ${4.3 * u}px ${FONT}`;
    ctx.fillText(tx().stats[k] ?? k, ar ? x + w - 9 * u : x + 9 * u, ty);
    const bx = ar ? x + 23 * u : x + 27 * u, bw = w - 50 * u;
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.beginPath();
    ctx.roundRect(bx, ty - 1.6 * u, bw, 3.2 * u, 1.6 * u);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(ar ? bx + bw * (1 - v / 99) : bx, ty - 1.6 * u, bw * (v / 99), 3.2 * u, 1.6 * u);
    ctx.fill();
    ctx.textAlign = ar ? 'left' : 'right';
    ctx.fillStyle = '#fff';
    ctx.fillText(String(v), ar ? x + 9 * u : x + w - 9 * u, ty);
    ty += 6.5 * u;
  }
  ctx.restore();
}

function drawCardBack(ctx: CanvasRenderingContext2D, x: number, y: number, w: number) {
  const h = w * 1.4, u = w / 100;
  ctx.save();
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#2b2f6b');
  g.addColorStop(1, '#14163a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6 * u);
  ctx.fill();
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 3 * u;
  for (let i = -h; i < w + h; i += 9 * u) {
    ctx.beginPath();
    ctx.moveTo(x + i, y);
    ctx.lineTo(x + i - h, y + h);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1 * u;
  ctx.beginPath();
  ctx.roundRect(x + 5 * u, y + 5 * u, w - 10 * u, h - 10 * u, 4 * u);
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${22 * u}px "Noto Color Emoji", sans-serif`;
  ctx.fillText('⭐', x + w / 2, y + h * 0.42);
  ctx.font = `900 ${9 * u}px ${FONT}`;
  ctx.fillText(tx().back, x + w / 2, y + h * 0.6);
  ctx.restore();
}

function pill(ctx: CanvasRenderingContext2D, x: number, y: number, h: number, text: string, bg: string, align: 'left' | 'center' | 'right' = 'center') {
  ctx.font = `800 ${h * 0.5}px ${FONT}`;
  const w = ctx.measureText(text).width + h * 0.9;
  const left = align === 'left' ? x : align === 'center' ? x - w / 2 : x - w;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(left, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + w / 2, y + h / 2 + h * 0.03);
  return w;
}

/** Draws the machine into the layer (transparent unless the layer has a background). */
export function drawCards(ctx: CanvasRenderingContext2D, l: GameLayer) {
  const s = state;
  if (!s?.running) return; // nothing on stream until the machine is switched on
  // Laid out for a 1080-wide column; a wide layer (landscape) gets a smaller machine so it all fits the height.
  const k = Math.min(l.w / 1080, l.h / 1560);
  const now = Date.now() + offset;
  ctx.save();
  ctx.beginPath();
  ctx.rect(l.x, l.y, l.w, l.h);
  ctx.clip();
  if (l.background) {
    ctx.fillStyle = l.background;
    ctx.fillRect(l.x, l.y, l.w, l.h);
  }
  const cx = l.x + l.w / 2;

  // The machine.
  const mw = 720 * k, mh = 150 * k, mx = cx - mw / 2, my = l.y + 110 * k;
  const slotY = my + mh;
  const printing = !!s.current && now < s.current.startedAt + 1400;
  ctx.fillStyle = '#1b1e3a';
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 3 * k;
  ctx.beginPath();
  ctx.roundRect(mx, my, mw, mh, 34 * k);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff';
  ctx.font = `900 ${50 * k}px ${FONT}`;
  ctx.direction = isAr() ? 'rtl' : 'ltr';
  ctx.fillText(tx().machine, cx, my + 62 * k);
  // Lights: chase while printing.
  for (let i = 0; i < 9; i++) {
    const on = printing ? (Math.floor(now / 90) + i) % 3 === 0 : i % 2 === Math.floor(now / 700) % 2;
    ctx.fillStyle = on ? '#fbbf24' : 'rgba(255,255,255,0.15)';
    ctx.beginPath();
    ctx.arc(mx + 120 * k + i * 60 * k, my + 112 * k, 8 * k, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#05060f';
  ctx.beginPath();
  ctx.roundRect(cx - 300 * k, slotY - 8 * k, 600 * k, 16 * k, 8 * k);
  ctx.fill();
  pill(ctx, mx + mw - 10 * k, my - 56 * k, 46 * k, isAr() ? tx().typeAny : tx().printed(s.count), 'rgba(0,0,0,0.55)', 'right');
  pill(ctx, mx + 10 * k, my - 56 * k, 46 * k, isAr() ? tx().printed(s.count) : tx().typeAny, 'rgba(0,0,0,0.55)', 'left');

  // The card being printed.
  const wallY = l.y + l.h - 330 * k;
  const cw = 540 * k, ch = cw * 1.4;
  const cy = Math.max(slotY + 20 * k, Math.min(l.y + Math.min(l.h * 0.5, 1000 * k) - ch / 2 + 60 * k, wallY - 90 * k - ch)); // clear of the wall below
  if (s.current) {
    const { card, startedAt, endsAt } = s.current;
    const t = now - startedAt, d = endsAt - startedAt;
    let y = cy, scale = 1, flip = 1, front = false, alpha = 1, x = cx - cw / 2;
    if (t < 1400) { // out of the slot
      y = slotY - ch + easeOut(clamp01(t / 1400)) * (ch * 0.55);
    } else if (t < 1900) { // down to the middle
      const p = easeOut((t - 1400) / 500);
      y = slotY - ch * 0.45 + p * (cy - (slotY - ch * 0.45));
    } else if (t < 2400) { // flip
      const p = (t - 1900) / 500;
      flip = Math.abs(Math.cos(Math.PI * p));
      front = p > 0.5;
    } else {
      front = true;
      if (t < 3000) scale = 1 + 0.08 * Math.sin(Math.PI * ((t - 2400) / 600));
      if (t > d - 600) { // off to the wall
        const p = easeOut(clamp01((t - (d - 600)) / 600));
        scale = 1 - p * 0.8;
        y = cy + p * (l.h - 420 * k - cy);
        x = cx - cw / 2 - p * (l.w * 0.3);
        alpha = 1 - p * 0.6;
      }
    }
    ctx.save();
    if (t < 1400) { // only the part out of the slot shows
      ctx.beginPath();
      ctx.rect(l.x, slotY, l.w, l.h);
      ctx.clip();
    }
    ctx.globalAlpha *= alpha;
    // Reveal burst behind the card.
    if (front && t < 3400) {
      const p = clamp01((t - 2200) / 1200), color = RARITY[card.rarity].color;
      ctx.save();
      ctx.translate(x + cw / 2, y + ch / 2);
      ctx.rotate(now / 1500);
      ctx.globalAlpha *= 0.55 * (1 - p);
      const rays = ctx.createRadialGradient(0, 0, cw * 0.2, 0, 0, cw * 1.2);
      rays.addColorStop(0, color);
      rays.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rays;
      for (let i = 0; i < 12; i++) {
        ctx.rotate((Math.PI * 2) / 12);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(cw * 1.2, -22 * k);
        ctx.lineTo(cw * 1.2, 22 * k);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.translate(x + cw / 2, y + ch / 2);
    ctx.scale(scale * flip, scale);
    if (front) drawCardFront(ctx, card, -cw / 2, -ch / 2, cw, now, true);
    else drawCardBack(ctx, -cw / 2, -ch / 2, cw);
    ctx.restore();
  } else {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    pill(ctx, cx, slotY + 40 * k, 60 * k, tx().waiting, 'rgba(0,0,0,0.6)');
  }

  // Up next + recent pulls.
  if (s.waiting) {
    const names = s.queue.slice(0, 3).map((n) => short(n, 14)).join(' · ');
    pill(ctx, cx, wallY - 70 * k, 50 * k, tx().upNext(`${names}${s.waiting > 3 ? ` +${s.waiting - 3}` : ''}`), 'rgba(0,0,0,0.6)');
  }
  const mini = 120 * k, gap = 14 * k, list = s.recent.slice(0, 7);
  let x = cx - (list.length * (mini + gap) - gap) / 2;
  for (const c of list) {
    drawCardFront(ctx, c, x, wallY, mini, now);
    x += mini + gap;
  }
  ctx.restore();
}
