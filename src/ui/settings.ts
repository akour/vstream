import { useSyncExternalStore } from 'react';

/** The backend's stream settings (shared by the Go live sheet and Settings). */
export interface Settings {
  destination: 'file' | 'youtube' | 'tiktok' | 'facebook' | 'rtmp';
  youtubeTitle: string;
  youtubePrivacy: 'public' | 'unlisted' | 'private';
  rtmpUrl: string;
  hasStreamKey: boolean;
  tiktokUrl: string;
  hasTiktokKey: boolean;
  facebookUrl: string;
  hasFacebookKey: boolean;
  encoder: 'libx264' | 'h264_nvenc' | 'h264_vaapi';
  videoBitrateKbps: number;
  quality: 1280 | 1920;
  engine: 'server' | 'window';
}

let settings: Settings | null = null;
let loadError = '';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
let loading: Promise<Settings | null> | null = null;

export function loadSettings() {
  loading ??= fetch('/api/settings')
    .then((r) => r.json())
    .then((s: Settings) => { settings = s; loadError = ''; emit(); return s; })
    .catch(() => { loadError = 'The vStream backend is not reachable.'; loading = null; emit(); return null; });
  return loading;
}
export const useSettings = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => settings);
export const settingsError = () => loadError;

/** Saves a change; returns an error message, or ''. */
export async function saveSettings(patch: Partial<Settings> & { streamKey?: string; tiktokKey?: string; facebookKey?: string }): Promise<string> {
  try {
    const res = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    const json = await res.json();
    if (!res.ok) return json.error || 'Could not save.';
    settings = json;
    emit();
    return '';
  } catch {
    return 'The vStream backend is not reachable.';
  }
}

/** This computer's microphone choice: '' = system default, 'none' = no mic, or a device id. */
const MIC_KEY = 'vss.micDeviceId';
export const micChoice = () => { try { return localStorage.getItem(MIC_KEY) ?? ''; } catch { return ''; } };
export const setMicChoice = (v: string) => { try { localStorage.setItem(MIC_KEY, v); } catch { /* per-computer convenience */ } };
export const micDeviceId = () => (micChoice() === 'none' ? null : micChoice());
