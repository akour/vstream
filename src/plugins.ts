import { useSyncExternalStore } from 'react';
import { hasChannel, onAudioChange, pluginAudioPort, removePluginAudio } from './audio';
import { sendControl } from './control';
import { isControl } from './mode';
import { onRemoteSources, remotePluginStatus } from './remote';
import { getState, subscribe } from './store';
import { CANVAS_H, CANVAS_W, type PluginLayer } from './types';

/**
 * Keeps one WebSocket per plugin layer (in every scene, so switching scenes is
 * instant and game pages keep their state). The backend renders the page in
 * headless Chromium and streams frames back; the latest frame is decoded to an
 * ImageBitmap for the render loop.
 *
 * Only layers that can be seen (the live scene, the preview scene and the scene
 * being transitioned to) get frames. The others keep their page running but the
 * backend stops capturing it, which saves a lot of CPU on both ends.
 */

export interface PluginStatus {
  state: 'connecting' | 'idle' | 'empty' | 'loading' | 'ready' | 'error';
  error?: string;
  warning?: string;
  title?: string;
}

export interface PluginInfo {
  id: string;
  name: string;
  description: string;
  url: string;
  width: number;
  height: number;
  transparent: boolean;
  params: { key: string; label: string; type: 'text' | 'number' | 'color' | 'select'; default: string; options?: string[] }[];
}

interface Conn {
  id: string;
  bitmap: ImageBitmap | null;
  status: PluginStatus;
  config: string; // last config the layer asked for
  active: boolean; // on screen: frames wanted
  sendTimer?: number;
  audioAttached: boolean;
}

const conns = new Map<string, Conn>();

let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
export function usePluginsVersion() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => version);
}

export const pluginFrame = (id: string) => conns.get(id)?.bitmap ?? null;
export const pluginStatus = (id: string): PluginStatus => (isControl() ? remotePluginStatus(id) : conns.get(id)?.status ?? { state: 'connecting' });
onRemoteSources(notify);
/** Engine: every plugin layer's status, for the studio windows. */
export const allPluginStatuses = () => Object.fromEntries([...conns].map(([id, c]) => [id, c.status]));

export function pluginUrl(l: PluginLayer) {
  if (!l.pluginId) return l.url.trim();
  const q = new URLSearchParams(l.params).toString();
  return `/plugins/${l.pluginId}/${q ? `?${q}` : ''}`;
}

function configFor(l: PluginLayer) {
  // Never render a page larger than the canvas can show; the renderer scales it up.
  const scale = Math.min(1, CANVAS_W / l.w, CANVAS_H / l.h);
  return JSON.stringify({ type: 'config', url: pluginUrl(l), width: Math.round(l.w * scale), height: Math.round(l.h * scale), transparent: l.transparent, css: l.css });
}

// Sockets, image decoding and audio delivery run in a worker (see pluginSocket.worker.ts).
const worker = new Worker(new URL('./pluginSocket.worker.ts', import.meta.url), { type: 'module' });
worker.onmessage = (e) => {
  const m = e.data;
  const c = conns.get(m.id);
  if (m.type === 'frame') {
    if (!c) return (m.bitmap as ImageBitmap).close();
    c.bitmap?.close();
    c.bitmap = m.bitmap;
  } else if (m.type === 'status' && c) {
    c.status = m.status;
    notify();
  }
};

/** Give each plugin a direct audio path (worker → mixer worklet) once the audio engine runs. */
function attachAudio() {
  for (const c of conns.values()) {
    if (c.audioAttached && hasChannel(c.id)) continue;
    const port = pluginAudioPort(c.id);
    if (!port) continue;
    worker.postMessage({ type: 'audio', id: c.id, port }, [port]);
    c.audioAttached = true;
  }
}

/** Engine with nothing to draw for (no window open, nothing streaming): no plugin frames at all. */
let paused = false;
export function setPluginsPaused(on: boolean) {
  if (paused === on) return;
  paused = on;
  if (getState().loaded) sync();
}

/** Scenes whose plugin layers are on screen right now. */
function shownScenes() {
  if (paused) return new Set<string>();
  const { project: p, transition: t, targetSceneId } = getState();
  return new Set([p.liveSceneId, targetSceneId, t?.toId ?? '', t?.fromId ?? ''].filter(Boolean));
}

function sync() {
  const live = new Map<string, PluginLayer>();
  const shownIds = new Set<string>();
  const shown = shownScenes();
  for (const sc of getState().project.scenes) {
    for (const l of sc.layers) {
      if (l.type !== 'plugin') continue;
      live.set(l.id, l);
      if (shown.has(sc.id) && l.visible !== false) shownIds.add(l.id);
    }
  }

  for (const [id, l] of live) {
    let c = conns.get(id);
    if (!c) {
      c = { id, bitmap: null, status: { state: 'connecting' }, config: configFor(l), active: shownIds.has(id), audioAttached: false };
      conns.set(id, c);
      const origin = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
      worker.postMessage({ type: 'open', id, config: c.config, active: c.active, origin });
      continue;
    }
    if (c.active !== shownIds.has(id)) {
      c.active = shownIds.has(id);
      worker.postMessage({ type: 'active', id, active: c.active });
    }
    const next = configFor(l);
    if (next !== c.config) {
      c.config = next;
      // Debounce: resizing by drag would otherwise reload the viewport every frame.
      clearTimeout(c.sendTimer);
      c.sendTimer = window.setTimeout(() => worker.postMessage({ type: 'config', id, config: next }), 250);
    }
  }
  for (const [id, c] of conns) {
    if (live.has(id)) continue;
    clearTimeout(c.sendTimer);
    worker.postMessage({ type: 'close', id });
    c.bitmap?.close();
    conns.delete(id);
    removePluginAudio(id);
  }
  attachAudio();
}

export function reloadPlugin(id: string) {
  if (isControl()) return sendControl({ type: 'cmd', name: 'reloadPlugin', id });
  const c = conns.get(id);
  if (!c) return;
  clearTimeout(c.sendTimer);
  worker.postMessage({ type: 'config', id, config: c.config });
  worker.postMessage({ type: 'reload', id });
}

let lastProject: unknown = null;
let lastTransition: unknown = null;
let lastTarget = '';
export function startPluginSync() {
  const run = () => {
    const { project, loaded, transition, targetSceneId } = getState();
    if (!loaded || (project === lastProject && transition === lastTransition && targetSceneId === lastTarget)) return;
    lastProject = project;
    lastTransition = transition;
    lastTarget = targetSceneId;
    sync();
  };
  subscribe(run);
  onAudioChange(attachAudio); // engine started, or a channel was dropped and must be re-attached
  run();
}

let catalog: Promise<PluginInfo[]> | null = null;
export function loadCatalog() {
  catalog ??= fetch('/api/plugins').then((r) => r.json()).catch(() => []);
  return catalog;
}
