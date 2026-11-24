import { useSyncExternalStore } from 'react';
import { ENGINE_TOKEN, isEngine } from './mode';

/**
 * The control channel between studio windows and the vStream engine, relayed
 * by the backend (/ws/control):
 *
 *   window → engine: {type:'state'} (scenes + running transition), start/stop,
 *                    commands (reload a source), 'M' + microphone PCM
 *   engine → window: output status, source statuses, audio levels,
 *                    'P' + JPEG program preview, 'E' + JPEG preview of the scene being edited
 *   backend → both:  {type:'engine'} (is the engine up), {type:'watchers'} (windows open)
 */

export const TAG_MIC = 0x4d; // 'M'
export const TAG_PROGRAM = 0x50; // 'P'
export const TAG_EDIT = 0x45; // 'E'
export const TAG_MONITOR = 0x41; // 'A': the engine's monitor mix, for this computer's speakers (raw PCM)
export const TAG_MONITOR_OPUS = 0x4f; // 'O': the same, as Opus packets
export const TAG_MIC_OPUS = 0x6d; // 'm': the microphone as Opus packets ('M' is raw PCM)
export const TAG_THUMB = 0x54; // 'T' + id length (1 byte) + scene id + JPEG: a scene thumbnail

type Handler = (msg: any) => void;
type BinHandler = (tag: number, data: Uint8Array) => void;

let ws: WebSocket | null = null;
let open = false;
const handlers = new Set<Handler>();
const binHandlers = new Set<BinHandler>();
const openHandlers = new Set<() => void>();

export interface EngineInfo { state: 'starting' | 'running' | 'down' | 'unknown'; error?: string }
let engineInfo: EngineInfo = { state: 'unknown' };
const infoListeners = new Set<() => void>();
export const useEngineInfo = () => useSyncExternalStore((l) => (infoListeners.add(l), () => infoListeners.delete(l)), () => engineInfo);
export const controlOpen = () => open;

export function onControl(fn: Handler) { handlers.add(fn); return () => handlers.delete(fn); }
export function onControlBinary(fn: BinHandler) { binHandlers.add(fn); return () => binHandlers.delete(fn); }
/** Runs now if connected, and again after every reconnect. */
export function onControlOpen(fn: () => void) { openHandlers.add(fn); if (open) fn(); return () => openHandlers.delete(fn); }

export function sendControl(msg: unknown) {
  if (open && ws) ws.send(JSON.stringify(msg));
}
export function sendControlBinary(tag: number, data: ArrayBuffer | Uint8Array, maxBuffered = 1 << 20) {
  if (!open || !ws || ws.bufferedAmount > maxBuffered) return false;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const msg = new Uint8Array(1 + bytes.byteLength);
  msg[0] = tag;
  msg.set(bytes, 1);
  ws.send(msg);
  return true;
}

export function connectControl() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const q = new URLSearchParams(isEngine() ? { role: 'engine', token: ENGINE_TOKEN } : { role: 'control' });
  const sock = new WebSocket(`${proto}://${location.host}/ws/control?${q}`);
  sock.binaryType = 'arraybuffer';
  ws = sock;
  sock.onopen = () => {
    open = true;
    openHandlers.forEach((fn) => fn());
  };
  sock.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const msg = JSON.parse(e.data);
      if (msg.type === 'engine') {
        engineInfo = { state: msg.state, error: msg.error };
        infoListeners.forEach((l) => l());
      }
      handlers.forEach((fn) => fn(msg));
      return;
    }
    const all = new Uint8Array(e.data as ArrayBuffer);
    binHandlers.forEach((fn) => fn(all[0], all.subarray(1)));
  };
  sock.onclose = () => {
    open = false;
    if (ws === sock) ws = null;
    if (!isEngine()) {
      engineInfo = { state: 'unknown' };
      infoListeners.forEach((l) => l());
    }
    setTimeout(connectControl, 1500);
  };
}
