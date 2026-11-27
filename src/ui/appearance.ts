import { useSyncExternalStore } from 'react';

/**
 * Appearance of the studio window: theme, accent color and size. Saved per
 * computer (each window or phone can look its own way); it never touches the stream.
 */
export type Theme = 'dark' | 'light' | 'system';
export type Size = 'compact' | 'normal' | 'large';
export interface Appearance { theme: Theme; accent: string; size: Size }

export const ACCENTS: [string, string][] = [
  ['#FFB01F', 'Amber'], ['#5B8CFF', 'Blue'], ['#35D49A', 'Green'], ['#A97BFF', 'Purple'], ['#FF5FA2', 'Pink'], ['#2EC4D6', 'Teal'],
];
const KEY = 'vss.appearance';
const DEFAULT: Appearance = { theme: 'dark', accent: ACCENTS[0][0], size: 'normal' };

const OLD_AMBER = '#f5b544'; // the default before the website-matched look; follow the new amber

function load(): Appearance {
  try {
    const a: Appearance = { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    return a.accent.toLowerCase() === OLD_AMBER ? { ...a, accent: DEFAULT.accent } : a;
  } catch { return DEFAULT; }
}
let current = load();
const listeners = new Set<() => void>();
export const useAppearance = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => current);

export function setAppearance(patch: Partial<Appearance>) {
  current = { ...current, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(current)); } catch { /* private mode: this session only */ }
  apply();
  listeners.forEach((l) => l());
}

const rgbOf = (hex: string) => { const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
function luminance([r, g, b]: number[]) {
  const [R, G, B] = [r, g, b].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Dark or light text, whichever reads better on the accent. */
function inkFor(hex: string) {
  return luminance(rgbOf(hex)) > 0.35 ? '#15120A' : '#FFFFFF';
}

/**
 * The accent as text (links, ranks, host names): amber reads well on the dark desk but
 * not on the light one, so mix it toward black (light) or white (dark) until it passes 4.5:1
 * against the panels.
 */
function textAccent(hex: string, theme: 'dark' | 'light') {
  const panel = theme === 'light' ? [0xe6, 0xe7, 0xe2] : [0x10, 0x12, 0x16];
  const toward = theme === 'light' ? 0 : 255;
  const base = rgbOf(hex);
  const bg = luminance(panel);
  for (let t = 0; t <= 1; t += 0.05) {
    const mix = base.map((v) => v + (toward - v) * t);
    if (contrast(luminance(mix), bg) >= 4.5) return toHex(mix);
  }
  return theme === 'light' ? '#000000' : '#ffffff';
}

const systemDark = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;

export function apply() {
  const root = document.documentElement;
  const theme = current.theme === 'system' ? (systemDark?.matches === false ? 'light' : 'dark') : current.theme;
  root.dataset.theme = theme;
  root.dataset.size = current.size;
  const hex = /^#[0-9a-f]{6}$/i.test(current.accent) ? current.accent : DEFAULT.accent;
  const n = parseInt(hex.slice(1), 16);
  root.style.setProperty('--cue', hex);
  root.style.setProperty('--cue-ink', inkFor(hex));
  root.style.setProperty('--cue-text', textAccent(hex, theme));
  root.style.setProperty('--cue-soft', `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${theme === 'light' ? 0.16 : 0.14})`);
}

/** Call once at startup (studio windows only). */
export function startAppearance() {
  apply();
  systemDark?.addEventListener('change', () => current.theme === 'system' && apply());
}
