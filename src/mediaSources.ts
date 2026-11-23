import Hls from 'hls.js';
import { useSyncExternalStore } from 'react';
import { attachMediaElement, onAudioChange, removePluginAudio } from './audio';
import { sendControl } from './control';
import { isControl } from './mode';
import { onRemoteSources, remoteMediaStatus } from './remote';
import { getState, subscribe } from './store';
import type { MediaLayer } from './types';

/**
 * Playback for media layers. Each layer gets a <video> element that the render
 * loop draws straight onto the canvas (hardware-decoded by the browser):
 *   - links: the backend resolves and repackages them as local HLS
 *     (/media/<id>/index.m3u8), played here with hls.js;
 *   - uploaded files: played directly from /uploads.
 * Its sound goes through the audio mixer like plugin audio.
 */

export interface MediaStatus {
  state: 'idle' | 'resolving' | 'running' | 'error' | 'ended' | 'playing';
  error?: string;
  title?: string;
  live?: boolean;
}

interface Player {
  id: string;
  key: string; // url or file it was set up for
  video: HTMLVideoElement;
  hls: Hls | null;
  status: MediaStatus;
  heartbeat?: number;
  audioAttached: boolean;
}

const players = new Map<string, Player>();

let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
export const useMediaSourcesVersion = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => version);

export function mediaFrame(id: string): HTMLVideoElement | null {
  const v = players.get(id)?.video;
  return v && v.readyState >= 2 && v.videoWidth > 0 ? v : null;
}
/** Debug: playback state of a media layer's element. */
export function debugMedia(id: string) {
  const p = players.get(id);
  if (!p) return null;
  const v = p.video;
  const b = v.buffered;
  return { status: p.status, t: +v.currentTime.toFixed(2), paused: v.paused, ready: v.readyState, size: `${v.videoWidth}x${v.videoHeight}`, muted: v.muted,
    buffered: b.length ? `${b.start(0).toFixed(1)}-${b.end(b.length - 1).toFixed(1)}` : '', dropped: v.getVideoPlaybackQuality?.().droppedVideoFrames, total: v.getVideoPlaybackQuality?.().totalVideoFrames };
}
export const mediaStatus = (id: string): MediaStatus => (isControl() ? remoteMediaStatus(id) : players.get(id)?.status ?? { state: 'idle' });
onRemoteSources(notify);
/** Engine: every media layer's status, for the studio windows. */
export const allMediaStatuses = () => Object.fromEntries([...players].map(([id, p]) => [id, p.status]));

function makeVideo() {
  const v = document.createElement('video');
  v.playsInline = true;
  v.crossOrigin = 'anonymous'; // same-origin anyway; keeps Web Audio capture allowed
  v.muted = true; // stays muted until its sound is routed through the mixer
  v.autoplay = true;
  return v;
}

function attachAudio(p: Player) {
  if (p.audioAttached) return;
  if (attachMediaElement(p.id, p.video)) {
    p.audioAttached = true;
    p.video.muted = false; // now only audible through the mixer's gains
  }
}

function playHls(p: Player, src: string) {
  p.hls?.destroy();
  if (!Hls.isSupported()) {
    p.video.src = src;
    return;
  }
  const hls = new Hls({ liveSyncDurationCount: 3, maxBufferLength: 12, backBufferLength: 10, enableWorker: true });
  hls.on(Hls.Events.ERROR, (_e, data) => {
    if (!data.fatal) return;
    if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
    else setTimeout(() => p.hls === hls && hls.loadSource(src), 2000); // playlist restarting on the backend
  });
  hls.loadSource(src);
  hls.attachMedia(p.video);
  p.hls = hls;
  p.video.play().catch(() => {});
}

/** Keeps the backend stream alive and starts playback once its playlist exists. */
async function beat(p: Player, url: string) {
  try {
    const res = await fetch('/api/media/ensure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: p.id, url }),
    });
    const st = await res.json();
    if (players.get(p.id) !== p) return;
    if (!res.ok) {
      p.status = { state: 'error', error: st.error };
    } else {
      const wasRunning = p.status.state === 'running';
      p.status = { state: st.state, error: st.error, title: st.title, live: st.live };
      if (st.state === 'running' && (!wasRunning || !p.hls)) playHls(p, st.playlist);
    }
  } catch {
    p.status = { state: 'error', error: 'Backend not reachable.' };
  }
  notify();
}

function setup(l: MediaLayer): Player {
  const p: Player = { id: l.id, key: '', video: makeVideo(), hls: null, status: { state: 'idle' }, audioAttached: false };
  players.set(l.id, p);
  configure(p, l);
  return p;
}

function configure(p: Player, l: MediaLayer) {
  const key = l.url.trim() ? `url:${l.url.trim()}` : l.file ? `file:${l.file}` : '';
  p.video.loop = l.loop;
  if (key === p.key) return;
  p.key = key;
  clearInterval(p.heartbeat);
  p.hls?.destroy();
  p.hls = null;
  p.video.removeAttribute('src');
  p.video.load();
  if (key.startsWith('url:')) {
    const url = l.url.trim();
    p.status = { state: 'resolving' };
    beat(p, url);
    // Every 3 s until it plays, then every 10 s to keep the backend stream alive.
    p.heartbeat = window.setInterval(() => beat(p, url), 3000);
    window.setTimeout(() => {
      if (players.get(p.id) === p && p.key === key) {
        clearInterval(p.heartbeat);
        p.heartbeat = window.setInterval(() => beat(p, url), 10_000);
      }
    }, 30_000);
  } else if (key.startsWith('file:')) {
    p.video.src = l.file;
    p.video.play().catch(() => {});
    p.status = { state: 'playing' };
  } else {
    p.status = { state: 'idle' };
  }
  notify();
}

function release(id: string) {
  const p = players.get(id);
  if (!p) return;
  clearInterval(p.heartbeat);
  p.hls?.destroy();
  p.video.pause();
  p.video.removeAttribute('src');
  p.video.load();
  players.delete(id);
  removePluginAudio(id);
  fetch(`/api/media/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  notify();
}

export function reloadMedia(id: string) {
  if (isControl()) return sendControl({ type: 'cmd', name: 'reloadMedia', id });
  const p = players.get(id);
  if (!p) return;
  fetch(`/api/media/${encodeURIComponent(id)}/restart`, { method: 'POST' }).catch(() => {});
  p.status = { state: 'resolving' };
  p.hls?.destroy();
  p.hls = null;
  notify();
}

/** Engine with nothing to draw for (no window open, nothing streaming): stop all media (restarted when needed). */
let paused = false;
export function setMediaPaused(on: boolean) {
  if (paused === on) return;
  paused = on;
  if (getState().loaded) sync();
}

function sync() {
  const live = new Map<string, MediaLayer>();
  if (!paused) for (const sc of getState().project.scenes) for (const l of sc.layers) if (l.type === 'media') live.set(l.id, l);
  for (const [id, l] of live) {
    const p = players.get(id);
    if (p) configure(p, l);
    else setup(l);
  }
  for (const id of [...players.keys()]) if (!live.has(id)) release(id);
  for (const p of players.values()) attachAudio(p);
}

let lastProject: unknown = null;
export function startMediaSync() {
  const run = () => {
    const { project, loaded } = getState();
    if (!loaded || project === lastProject) return;
    lastProject = project;
    sync();
  };
  subscribe(run);
  onAudioChange(() => {
    for (const p of players.values()) attachAudio(p);
  });
  run();
}
