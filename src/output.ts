import { myDevice } from './remoteCam';
import { useSyncExternalStore } from 'react';
import { attachMic, audioRenders, captureStreamMix, detachMic, startAudio } from './audio';
import { onControl, sendControl } from './control';
import { onProgramFrame, programCanvas, setProgramHeight } from './engine';
import { ORIENTATION } from './types';
import { startMicSender, stopMicSender } from './micSender';
import { isControl } from './mode';
import { FPS } from './types';

/**
 * Program output → local backend → FFmpeg (VAAPI/x264) → RTMP or test file.
 *
 * Video: WebCodecs H.264 encoder, driven on an exact 1/30 s grid. Each encoded
 * frame carries its slot number; slots the studio couldn't fill (a stall, or
 * the encoder still busy) are simply skipped, and the backend's container keeps
 * the real timing so FFmpeg holds the previous frame there. The video timeline
 * always equals real time, locked to the audio. (MediaRecorder re-stamps
 * frames itself, so gaps used to shrink the video timeline instead.)
 * The browser encodes a light intermediate at the chosen quality (720×1280 by
 * default; Chrome on Linux only has a software H.264 encoder); FFmpeg does the
 * final hardware encode.
 *
 * Audio: the mixer's stream mix as raw PCM (no browser audio encoding).
 * Messages: 'H' + uint32 slot + H.264 Annex B access unit, 'A' + Int16 stereo 48 kHz PCM, JSON control.
 */

/** sent: frames encoded; dropped: slots skipped (shown as a held frame). */
export const outputPerf = { sent: 0, dropped: 0 };

const TAG_H = 0x48;
const TAG_A = 0x41;

function startVideo(ws: WebSocket, height: number, onError: (msg: string) => void) {
  let forceKey = true;
  outputPerf.sent = 0;
  outputPerf.dropped = 0;
  setProgramHeight(height); // draw the program at the stream's size: no extra scaling step
  const w = programCanvas.width;
  height = programCanvas.height; // `height` was the long side; portrait or landscape decides the rest
  const scaled = document.createElement('canvas');
  scaled.width = w;
  scaled.height = height;
  const sctx = scaled.getContext('2d', { alpha: false })!;
  sctx.imageSmoothingQuality = 'high';

  if (typeof VideoEncoder === 'undefined') throw new Error('This browser lacks WebCodecs (use a recent Chrome or Edge).');
  const enc = new VideoEncoder({
    output: (chunk) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const msg = new Uint8Array(5 + chunk.byteLength);
      msg[0] = TAG_H;
      new DataView(msg.buffer).setUint32(1, Math.round((chunk.timestamp * FPS) / 1_000_000));
      chunk.copyTo(msg.subarray(5));
      ws.send(msg);
    },
    error: (e) => onError(`Video encoder: ${e.message}`),
  });
  enc.configure({
    codec: 'avc1.640028', // High profile, level 4.0 (fits 1080×1920 @ 30)
    width: w,
    height,
    bitrate: Math.max(w, height) >= 1920 ? 16_000_000 : 10_000_000,
    framerate: FPS,
    latencyMode: 'realtime',
    avc: { format: 'annexb' },
  });

  const t0 = performance.now();
  let lastSlot = -1;
  let lastKey = -Infinity;
  const off = onProgramFrame(() => {
    if (enc.state !== 'configured') return;
    const slot = Math.floor((performance.now() - t0) / (1000 / FPS));
    if (slot <= lastSlot) return; // two ticks in one slot
    outputPerf.dropped += slot - lastSlot - 1; // skipped slots → held frames
    lastSlot = slot;
    if (enc.encodeQueueSize > 3) { // encoder still busy: skip rather than pile up work
      outputPerf.dropped++;
      return;
    }
    const direct = programCanvas.width === w && programCanvas.height === height;
    if (!direct) sctx.drawImage(programCanvas, 0, 0, w, height);
    const keyFrame = forceKey || slot - lastKey >= FPS * 2;
    forceKey = false;
    if (keyFrame) lastKey = slot;
    const frame = new VideoFrame(direct ? programCanvas : scaled, { timestamp: Math.round((slot * 1_000_000) / FPS), duration: Math.round(1_000_000 / FPS) });
    enc.encode(frame, { keyFrame });
    frame.close();
    outputPerf.sent++;
  });

  return {
    keyFrame: () => { forceKey = true; },
    stop: async () => {
      off();
      // A stuck encoder (e.g. after a GPU failure) must never block ending the stream.
      if (enc.state === 'configured') await Promise.race([enc.flush().catch(() => {}), new Promise((r) => setTimeout(r, 2000))]);
      if (enc.state !== 'closed') enc.close();
    },
  };
}

export interface OutputStatus {
  state: 'idle' | 'connecting' | 'starting' | 'live' | 'reconnecting' | 'stopping' | 'stopped' | 'failed';
  destination?: 'file' | 'youtube' | 'tiktok' | 'facebook' | 'rtmp';
  startedAt?: number;
  stats?: { frame: number; fps: number; time: string; bitrate: string; speed: number } | null;
  error?: string;
  file?: string;
  notice?: string;
  /** Backend has lost the studio's picture and is holding the last frame. */
  holding?: boolean;
  restarts?: number;
  /** This window lost its connection to the backend and is rejoining. */
  rejoining?: boolean;
}

let status: OutputStatus = { state: 'idle' };
const listeners = new Set<() => void>();
function set(next: OutputStatus) {
  status = next;
  listeners.forEach((l) => l());
}
export function useOutputStatus() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => status);
}

/**
 * The stream lives in the backend, not in this window: closing or reloading
 * vStream, or losing the connection, never ends it — this window rejoins and
 * carries on (the backend holds the last frame meanwhile). Only stopOutput()
 * (End stream) ends it, or ending the broadcast on YouTube.
 */
interface Opts { micDeviceId: string | null; quality: number }
interface Session {
  opts: Opts;
  ws?: WebSocket;
  mic?: MediaStream;
  audioOk: boolean;
  video?: ReturnType<typeof startVideo>;
  stopAudio?: () => void;
  ending: boolean; // user pressed End stream
  over: boolean;
  retry?: ReturnType<typeof setTimeout>;
}
let session: Session | null = null;

export const BUSY_STATES = ['connecting', 'starting', 'live', 'reconnecting', 'stopping'];

async function prepareAudio(s: Session) {
  if (s.opts.micDeviceId !== null && !s.mic) {
    try {
      s.mic = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: s.opts.micDeviceId ? { exact: s.opts.micDeviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      return `Microphone: ${(e as Error).message}`;
    }
  }
  try {
    const engine = await startAudio();
    if (await audioRenders(engine)) {
      if (s.mic) attachMic(s.mic);
      s.audioOk = true;
    }
  } catch { /* backend fills in silence */ }
  return '';
}

/** Browsers only start audio after a click: if a rejoin happens without one, bring audio back on the next click. */
function audioOnNextClick(s: Session) {
  const retry = async () => {
    window.removeEventListener('pointerdown', retry, true);
    window.removeEventListener('keydown', retry, true);
    if (session !== s || s.over) return;
    await prepareAudio(s);
    if (s.audioOk) {
      set({ ...status, notice: '' });
      if (s.ws?.readyState === WebSocket.OPEN) startPcm(s, s.ws);
    } else audioOnNextClick(s);
  };
  window.addEventListener('pointerdown', retry, true);
  window.addEventListener('keydown', retry, true);
}

function startPcm(s: Session, ws: WebSocket) {
  s.stopAudio?.();
  s.stopAudio = captureStreamMix((pcm) => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const msg = new Uint8Array(1 + pcm.byteLength);
    msg[0] = TAG_A;
    msg.set(new Uint8Array(pcm), 1);
    ws.send(msg);
  });
}

function stopMedia(s: Session) {
  const v = s.video;
  s.video = undefined;
  s.stopAudio?.();
  s.stopAudio = undefined;
  return v ? v.stop() : Promise.resolve();
}

function connect(s: Session, resume: boolean) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const q = new URLSearchParams({ fps: String(FPS), orient: ORIENTATION, ...(resume ? { resume: '1' } : {}) });
  const ws = new WebSocket(`${proto}://${location.host}/ws/ingest?${q}`);
  ws.binaryType = 'arraybuffer';
  s.ws = ws;

  const startVideoHere = () => {
    try {
      s.video = startVideo(ws, s.opts.quality, (msg) => {
        // Encoder trouble: start a fresh encoder; the backend holds the picture meanwhile.
        console.error(msg);
        void stopMedia(s).then(() => { if (session === s && !s.over && ws.readyState === WebSocket.OPEN) { startVideoHere(); if (s.audioOk) startPcm(s, ws); } });
      });
    } catch (e) {
      set({ ...status, error: (e as Error).message });
    }
  };
  ws.onopen = () => {
    if (session !== s) return ws.close();
    startVideoHere();
    if (s.audioOk) startPcm(s, ws);
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data as string);
    if (msg.type === 'status') set({ ...status, ...msg.status, rejoining: false, state: s.ending && msg.status.state !== 'stopped' && msg.status.state !== 'failed' ? 'stopping' : msg.status.state });
    else if (msg.type === 'keyframe') s.video?.keyFrame();
    else if (msg.type === 'error') { s.over = true; set({ state: 'failed', error: msg.message }); }
    else if (msg.type === 'none' || msg.type === 'ended') {
      s.over = true;
      if (msg.type === 'none') set(status.state === 'stopped' || status.state === 'failed' ? status : { state: 'idle' });
    } else if (msg.type === 'replaced') s.over = true; // another vStream window took over
  };
  ws.onclose = () => {
    void stopMedia(s);
    if (session !== s) return;
    if (s.over) return finish(s);
    // Lost the backend (restart, update, crash): rejoin. The stream keeps going there.
    set({ ...status, rejoining: true });
    clearTimeout(s.retry);
    s.retry = setTimeout(() => { if (session === s && !s.over) connect(s, true); }, 2000);
  };
}

function finish(s: Session) {
  clearTimeout(s.retry);
  void stopMedia(s);
  if (s.mic) detachMic();
  s.mic?.getTracks().forEach((t) => t.stop());
  if (session === s) session = null;
  if (BUSY_STATES.includes(status.state)) set({ ...status, state: s.ending ? 'stopped' : status.state, rejoining: false });
}

/**
 * micDeviceId: '' = default mic, a device id, or null = no mic. The audio is
 * the mixer's stream mix; without a working audio engine the backend sends silence.
 * resume: rejoin a stream that is already running (never starts a new one).
 */
export async function startOutput({ micDeviceId, quality = 1280 }: { micDeviceId: string | null; quality?: number }, resume = false) {
  if (isControl()) return controlStart(micDeviceId, quality, resume);
  if (session) return;
  const s: Session = (session = { opts: { micDeviceId, quality }, audioOk: false, ending: false, over: false });
  if (!resume) set({ state: 'connecting' });
  const micError = await prepareAudio(s);
  if (micError && !resume) {
    session = null;
    set({ state: 'failed', error: micError });
    return;
  }
  if (!s.audioOk) {
    if (resume) audioOnNextClick(s);
    set({ ...status, notice: resume ? 'Click anywhere in vStream to bring the stream audio back.' : 'Audio engine unavailable in this browser: the stream gets silent audio.' });
  }
  connect(s, resume);
}

/** On opening vStream: if a stream is running, rejoin it. */
export async function rejoinIfLive(opts: { micDeviceId: string | null; quality: number }) {
  if (isControl()) {
    // Only the device that started the stream sends its microphone (after a reload too);
    // opening the studio on a phone mid-stream must not add the phone's mic.
    controlMic = micOwner() ? opts.micDeviceId : null;
    return;
  }
  if (session) return;
  try {
    const st = await fetch('/api/stream/status').then((r) => r.json());
    if (BUSY_STATES.includes(st.state)) {
      set({ ...st, rejoining: true });
      await startOutput(opts, true);
    }
  } catch { /* backend not up yet */ }
}

/** End stream: the only way this window ends a stream. */
export function stopOutput() {
  if (isControl()) {
    set({ ...status, state: 'stopping' });
    sendControl({ type: 'stop' });
    return;
  }
  const s = session;
  if (!s) { // this window isn't attached (yet): end it in the backend directly
    set({ ...status, state: 'stopping' });
    void fetch('/api/stream/stop', { method: 'POST' }).then(() => set({ ...status, state: 'stopped', rejoining: false }));
    return;
  }
  s.ending = true;
  set({ ...status, state: 'stopping' });
  // Flush the last encoded chunk, then ask the backend to finish the stream;
  // it closes the socket when FFmpeg is done.
  stopMedia(s).then(() => {
    if (s.ws?.readyState === WebSocket.OPEN) s.ws.send(JSON.stringify({ type: 'stop' }));
    else {
      // Not connected right now: tell the backend directly.
      fetch('/api/stream/stop', { method: 'POST' }).finally(() => { s.over = true; finish(s); });
    }
  });
}

// ---- control mode: the engine makes the stream; this window starts/stops it and sends the mic ----

let controlMic: string | null = null;
let controlWired = false;
let engineState: OutputStatus['state'] | null = null; // as last reported by the engine
const MIC_OWNER = 'vss.micOwner'; // this device started the running stream: its mic is the stream's
const micOwner = () => { try { return localStorage.getItem(MIC_OWNER) === '1'; } catch { return false; } };
const setMicOwner = (on: boolean) => { try { if (on) localStorage.setItem(MIC_OWNER, '1'); else localStorage.removeItem(MIC_OWNER); } catch { /* per-window only */ } };

async function syncMic() {
  if (BUSY_STATES.includes(status.state) && status.state !== 'stopping' && controlMic !== null) {
    const err = await startMicSender(controlMic);
    set({ ...status, notice: err || (status.notice?.startsWith('Microphone') ? '' : status.notice) });
  } else stopMicSender();
}

/** Control mode: the engine's output status. */
export function wireControlOutput() {
  if (controlWired) return;
  controlWired = true;
  onControl((msg) => {
    if (msg.type === 'micOwner') {
      // Someone else took the mic ("use this device's mic"): stop sending ours.
      if (msg.dev && msg.dev !== myDevice && controlMic !== null) { setMicOwner(false); controlMic = null; void syncMic(); }
      return;
    }
    if (msg.type !== 'status') return;
    const was = engineState;
    const now: OutputStatus['state'] = msg.status.state;
    engineState = now;
    set({ ...msg.status, rejoining: false });
    // The engine went from streaming to not: the stream is over, nobody's mic is wanted until the next start.
    if (was && BUSY_STATES.includes(was) && !BUSY_STATES.includes(now)) { setMicOwner(false); controlMic = null; }
    void syncMic();
  });
}

/** Control mode, while streaming: make this device's microphone the stream's (the other device stops sending). */
export async function takeMic(micDeviceId: string) {
  controlMic = micDeviceId;
  setMicOwner(true);
  sendControl({ type: 'mic', take: true });
  await syncMic();
}

async function controlStart(micDeviceId: string | null, quality: number, resume: boolean) {
  if (resume) return;
  controlMic = micDeviceId;
  setMicOwner(micDeviceId !== null);
  if (micDeviceId !== null) {
    const err = await startMicSender(micDeviceId); // ask for the mic now (and show a clear error), not after going live
    if (err) return set({ state: 'failed', error: err });
  }
  set({ state: 'connecting' });
  sendControl({ type: 'start', quality });
}

/** Engine: report every output status change to the studio windows. */
export function onOutputStatus(fn: (s: OutputStatus) => void) {
  listeners.add(() => fn(status));
  fn(status);
}
export const outputStatusNow = () => status;
