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

/** Dark or light text, whichever reads better on the accent. */
function inkFor(hex: string) {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.35 ? '#15120A' : '#FFFFFF';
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
  root.style.setProperty('--cue-soft', `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${theme === 'light' ? 0.16 : 0.14})`);
}

/** Call once at startup (studio windows only). */
export function startAppearance() {
  apply();
  systemDark?.addEventListener('change', () => current.theme === 'system' && apply());
}
