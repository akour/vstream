import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { channelLevel } from '../audio';
import { attachThumb } from '../thumbs';
import { useStore } from '../store';
import { CANVAS_H, CANVAS_W } from '../types';

/* ---------- icons (24×24 strokes) ---------- */
const ICONS = {
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M3 3l18 18 M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2 M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  lock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4', unlock: 'M6 11h12v10H6z M8 11V7a4 4 0 0 1 7.5-2',
  plus: 'M12 5v14 M5 12h14', trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13', up: 'M12 19V5 M6 11l6-6 6 6', down: 'M12 5v14 M6 13l6 6 6-6',
  text: 'M5 7V5h14v2 M12 5v14 M9 19h6', video: 'M3 6h13v12H3z M16 10l5-3v10l-5-3', globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3a14 14 0 0 1 0 18 M12 3a14 14 0 0 0 0 18',
  image: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M15.5 9.5h.01', camera: 'M4 8h3l2-3h6l2 3h3v11H4z M12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  screen: 'M3 4h18v13H3z M8 21h8 M12 17v4', plugin: 'M9 3v4 M15 3v4 M6 7h12v5a6 6 0 0 1-12 0z M12 18v3',
  trivia: 'M9.2 9a2.9 2.9 0 1 1 4 2.7c-.8.4-1.2 1-1.2 1.8V15 M12 18h.01 M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19z',
  cards: 'M8 3h11v15H8z M5 7v14h11', boss: 'M12 3a8 8 0 0 0-8 8c0 2.6 1.2 4.5 3 5.7V20h10v-3.3c1.8-1.2 3-3.1 3-5.7a8 8 0 0 0-8-8z M9 11h.01 M15 11h.01 M10.5 20v-2 M13.5 20v-2', first: 'M3 12h7 M7 9l3 3-3 3 M14 6h7v12h-7z M17.5 10v4', chat: 'M4 5h16v11H9l-5 4z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z M5 11a7 7 0 0 0 14 0 M12 18v3',
  micOff: 'M3 3l18 18 M9 9v3a3 3 0 0 0 5.1 2.1 M15 9.3V6a3 3 0 0 0-5.9-.6 M17 16.9A7 7 0 0 1 5 11 M19 11a7 7 0 0 1-.1 1.2 M12 18v3',
  vol: 'M4 9h4l5-4v14l-5-4H4z M16 9a4 4 0 0 1 0 6 M18.5 6.5a8 8 0 0 1 0 11', volOff: 'M4 9h4l5-4v14l-5-4H4z M17 9l5 6 M22 9l-5 6',
  headphones: 'M4 15v-3a8 8 0 0 1 16 0v3 M4 15h3v6H4z M17 15h3v6h-3z',
  check: 'M5 12l5 5 9-10', x: 'M6 6l12 12 M18 6L6 18', chevron: 'M9 6l6 6-6 6', back: 'M15 6l-6 6 6 6',
  cloud: 'M7 18a4.5 4.5 0 1 1 .8-8.9A6 6 0 0 1 19.5 11 3.5 3.5 0 0 1 18 18z', monitor: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  safe: 'M7 2.5h10v19H7z M7 16.5h10 M14 2.5v14', play: 'M7 4l13 8-13 8z', stop: 'M6 6h12v12H6z', bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  pin: 'M12 16v6 M8 3h8l-1 6 3 4H6l3-4z', kbd: 'M3 6h18v12H3z M7 10h.01 M11 10h.01 M15 10h.01 M7 14h10',
  scenes: 'M8 3h8v18H8z M4 6v12 M20 6v12', stats: 'M4 20V11 M10 20V5 M16 20v-7 M22 20H2', edit: 'M4 20h4L19 9l-4-4L4 16z',
  dots: 'M5 12h.01 M12 12h.01 M19 12h.01', grip: 'M9 6h.01 M15 6h.01 M9 12h.01 M15 12h.01 M9 18h.01 M15 18h.01', games: 'M6 9h12a4 4 0 0 1 0 8c-1.5 0-2.3-1-3-2H9c-.7 1-1.5 2-3 2a4 4 0 0 1 0-8z M8 11v3 M6.5 12.5h3 M15.5 12h.01 M17.5 13.5h.01',
  facebook: 'M15 3h-2.5A3.5 3.5 0 0 0 9 6.5V10H6.5v3.5H9V21h3.5v-7.5h2.8l.7-3.5h-3.5V7a1 1 0 0 1 1-1H15z',
  tiktok: 'M14 3v11.5a3.5 3.5 0 1 1-3.5-3.5 M14 3c.4 2.8 2.4 4.8 5.5 5', youtube: 'M3 7.5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z M10 9l5 3-5 3z', rec: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  warn: 'M12 3l10 18H2z M12 10v4 M12 17.5h.01', refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7', upload: 'M12 16V4 M6 10l6-6 6 6 M4 20h16',
  users: 'M9 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1 M16 4.3a3.5 3.5 0 0 1 0 6.4 M22 20v-1a5 5 0 0 0-3.5-4.8',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
} as const;
export type IconName = keyof typeof ICONS;
export function Icon({ n, s = 18 }: { n: IconName; s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={ICONS[n]} />
    </svg>
  );
}

/* ---------- small helpers ---------- */
export const fmtNum = (n: number | null | undefined) => (n == null ? '—' : n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K` : Math.round(n).toLocaleString('en-US'));
const pad2 = (v: number) => String(v).padStart(2, '0');
export const timecode = (sec: number) => `${pad2(Math.floor(sec / 3600))}:${pad2(Math.floor(sec / 60) % 60)}:${pad2(Math.floor(sec) % 60)}`;
export const human = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.floor(sec / 60) % 60}m` : sec >= 60 ? `${Math.floor(sec / 60)}m ${Math.floor(sec) % 60}s` : `${Math.floor(sec)}s`);
export const initials = (name: string) => (name.replace(/[^\p{L}\p{N} ]/gu, ' ').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2) || name.slice(0, 1) || '?').toUpperCase();
export const hueOf = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) % 360; };
export const typing = (el: EventTarget | null) => el instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
export function local<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v == null ? fallback : (JSON.parse(v) as T); } catch { return fallback; }
}
export function setLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* per-window convenience only */ }
}
export function useLocal<T>(key: string, fallback: T) {
  const [v, setV] = useState<T>(() => local(key, fallback));
  return [v, (next: T) => { setV(next); setLocal(key, next); }] as const;
}
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}
export function useSize<T extends HTMLElement>(): [RefObject<T>, { w: number; h: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}
export function useMedia(q: string) {
  const [m, setM] = useState(() => matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const h = () => setM(mq.matches); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h); }, [q]);
  return m;
}
/** Calls fn on a pointer-down outside ref (while active). */
export function useOutside(ref: RefObject<HTMLElement>, fn: () => void, active = true) {
  const f = useRef(fn);
  f.current = fn;
  useEffect(() => {
    if (!active) return;
    const h = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) f.current(); };
    document.addEventListener('pointerdown', h, true);
    return () => document.removeEventListener('pointerdown', h, true);
  }, [active, ref]);
}

/* ---------- controls ---------- */
export function Field({ label, aside, hint, error, children }: { label: ReactNode; aside?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-l"><span>{label}</span>{aside}</span>
      {children}
      {error ? <span className="field-err">{error}</span> : hint ? <span className="field-h">{hint}</span> : null}
    </div>
  );
}
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`switch${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <span className="knob" />
    </button>
  );
}
export function Seg<T extends string | number>({ value, options, onChange, label, size = '', disabled }: {
  value: T; options: [T, ReactNode, IconName?][]; onChange: (v: T) => void; label: string; size?: string; disabled?: boolean;
}) {
  return (
    <div className={`seg ${size}`} role="radiogroup" aria-label={label}>
      {options.map(([v, t, icon]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} disabled={disabled} onClick={() => onChange(v)}>
          {icon && <Icon n={icon} s={15} />}{t}
        </button>
      ))}
    </div>
  );
}
export function RoleBadge({ role }: { role?: string }) {
  if (role !== 'member' && role !== 'mod' && role !== 'host') return null;
  return <span className={`role ${role}`}>{{ member: 'Member', mod: 'Mod', host: 'Host' }[role]}</span>;
}
export function Avatar({ name, photo, size }: { name: string; photo?: string; size?: 'lg' }) {
  const [broken, setBroken] = useState(false);
  if (photo && !broken) return <img className={`av${size ? ` ${size}` : ''}`} src={`/api/avatar?u=${encodeURIComponent(photo)}`} alt="" onError={() => setBroken(true)} />;
  return <span className={`av${size ? ` ${size}` : ''}`} style={{ '--hue': hueOf(name) } as CSSProperties}>{initials(name)}</span>;
}
export function Kpi({ k, v, sub, tone }: { k: string; v: ReactNode; sub?: ReactNode; tone?: 'ok' | 'bad' | 'warn' }) {
  return <div className="kpi"><span className="label">{k}</span><strong className={tone ?? ''}>{v}</strong>{sub && <span className="sub">{sub}</span>}</div>;
}
export function Spark({ values, w = 92, h = 26 }: { values: number[]; w?: number; h?: number }) {
  if (values.length < 2) return <svg width={w} height={h} className="spark" aria-hidden="true" />;
  const max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 2 - ((v - min) / Math.max(1, max - min)) * (h - 4)]);
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} className="spark" aria-hidden="true">
      <polyline points={pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')} style={{ fill: 'none', stroke: 'var(--cue)', strokeWidth: 1.6, strokeLinejoin: 'round' }} />
      <circle cx={last[0]} cy={last[1]} r={2.6} style={{ fill: 'var(--cue)' }} />
    </svg>
  );
}
/** Live peak meter for a mixer channel, drawn outside React. */
export function Meter({ channel }: { channel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0, shown = 0;
    const loop = () => {
      const peak = channelLevel(channel);
      shown = Math.max(peak, shown * 0.86);
      const db = shown > 0 ? 20 * Math.log10(shown) : -60;
      const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
      if (ref.current) ref.current.style.clipPath = `inset(0 ${(100 - pct).toFixed(1)}% 0 0)`;
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [channel]);
  return <div className="meter" aria-hidden="true"><div className="meter-fill" ref={ref} /></div>;
}

/** Fits the stage (9:16, or 16:9 in landscape) in the space left; `reserve` keeps room (px) for a label stuck to it. Children get the stage width in px. */
export function FitStage({ children, reserve = 0 }: { children: (sw: number) => ReactNode; reserve?: number }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>();
  useStore((s) => s.project.orientation); // re-fit when the stage turns
  const sw = Math.floor(Math.max(0, Math.min(w, ((h - reserve) * CANVAS_W) / CANVAS_H)));
  return <div className="fit" ref={ref}>{sw > 20 && children(sw)}</div>;
}
/** A small live picture of a scene. */
export function Thumb({ sceneId, w }: { sceneId: string; w: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => attachThumb(ref.current!, sceneId), [sceneId]);
  useStore((s) => s.project.orientation);
  return <canvas ref={ref} className="thumb" style={{ width: w, height: Math.round((w * CANVAS_H) / CANVAS_W) }} />;
}

/* ---------- toasts ---------- */
interface Toast { id: number; text: string; tone: '' | 'ok' | 'live' | 'bad' }
let toasts: Toast[] = [];
let toastSeq = 0;
const toastListeners = new Set<() => void>();
const emitToasts = () => toastListeners.forEach((l) => l());
export function toast(text: string, tone: Toast['tone'] = '') {
  const id = ++toastSeq;
  toasts = [...toasts, { id, text, tone }].slice(-3);
  emitToasts();
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emitToasts(); }, tone === 'bad' ? 6000 : 2800);
}
export function Toasts() {
  const list = useSyncExternalStore((l) => (toastListeners.add(l), () => toastListeners.delete(l)), () => toasts);
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.tone === 'live' ? <span className="dot pulse" /> : t.tone === 'ok' ? <Icon n="check" s={15} /> : t.tone === 'bad' ? <Icon n="warn" s={15} /> : null}
          {t.text}
        </div>
      ))}
    </div>
  );
}

/* ---------- sheets ---------- */
export type SheetName = 'golive' | 'end' | 'settings' | 'shortcuts' | null;
let sheet: SheetName = null;
const sheetListeners = new Set<() => void>();
export const openSheet = (s: SheetName) => { sheet = s; sheetListeners.forEach((l) => l()); };
export const closeSheet = () => openSheet(null);
export const useSheet = () => useSyncExternalStore((l) => (sheetListeners.add(l), () => sheetListeners.delete(l)), () => sheet);
export function Sheet({ title, sub, children, foot, wide }: { title: string; sub?: ReactNode; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('.sheet-body input, .sheet-body select, .sheet-body button');
    el?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) closeSheet(); }}>
      <div className={`sheet${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="sheet-head">
          <div><h2>{title}</h2>{sub && <p className="muted">{sub}</p>}</div>
          <button className="icon-btn" onClick={closeSheet} aria-label="Close"><Icon n="x" /></button>
        </header>
        <div className="sheet-body">{children}</div>
        {foot && <footer className="sheet-foot">{foot}</footer>}
      </div>
    </div>
  );
}
