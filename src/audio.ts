import { useSyncExternalStore } from 'react';
import { isControl, isEngine } from './mode';
import { remoteHasChannel, remoteLevel } from './remote';
import { getState } from './store';
import type { AudioLayer, Layer, MonitorMode } from './types';

/**
 * Studio audio mixer (OBS model):
 *
 *   plugin PCM ─▶ jitter-buffer player ─▶ volume ─┬─▶ [stream gain] ─▶ stream bus ─▶ MediaRecorder
 *   microphone ─────────────────────────▶ volume ─┤
 *                                                  └─▶ [monitor gain] ─▶ your speakers
 *
 * In the engine (no speakers) the monitor mix goes to the studio windows
 * instead, and the microphone arrives from a studio window as PCM.
 *
 * Stream/monitor gains follow the program: only sources in the live scene are
 * heard, and they cross-fade with scene transitions.
 */

export const RATE = 48000;

const WORKLET = `
class PcmPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = ${RATE} * 2;           // 2 s ring buffer
    this.L = new Float32Array(this.size);
    this.R = new Float32Array(this.size);
    this.r = 0; this.w = 0; this.n = 0;
    this.target = ${Math.round(RATE * 0.15)};  // 150 ms jitter buffer
    this.buffering = true;
    this.underruns = 0; this.drops = 0; this.frames = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'stats') { this.port.postMessage({ underruns: this.underruns, drops: this.drops, buffered: this.n }); return; }
      if (e.data && e.data.pcmPort) { e.data.pcmPort.onmessage = (m) => this.push(m.data); return; }
      this.push(e.data);
    };
  }
  push(data) {
    const d = new Int16Array(data);
    for (let i = 0; i < d.length; i += 2) {
      if (this.n >= this.size) { this.r = (this.r + 1) % this.size; this.n--; }
      this.L[this.w] = d[i] / 32768;
      this.R[this.w] = d[i + 1] / 32768;
      this.w = (this.w + 1) % this.size;
      this.n++;
    }
    // Clock drift / bursts: never let latency grow past 3x the target.
    if (this.n > this.target * 3) {
      const drop = this.n - this.target;
      this.drops++;
      this.r = (this.r + drop) % this.size;
      this.n -= drop;
    }
  }
  process(_inputs, outputs) {
    const L = outputs[0][0], R = outputs[0][1] || L;
    if (this.buffering) {
      if (this.n < this.target) return true;
      this.buffering = false;
    }
    for (let i = 0; i < L.length; i++) {
      if (this.n === 0) { this.buffering = true; this.underruns++; break; }
      L[i] = this.L[this.r];
      R[i] = this.R[this.r];
      this.r = (this.r + 1) % this.size;
      this.n--;
    }
    return true;
  }
}
registerProcessor('vss-pcm-player', PcmPlayer);

// Stream mix → 16-bit stereo PCM in 40 ms chunks. Emits silence too, so the
// stream's audio timeline is continuous (no timestamps to get wrong).
class PcmCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(3840); this.n = 0; }
  process(inputs) {
    const L = inputs[0] && inputs[0][0], R = (inputs[0] && inputs[0][1]) || L;
    const len = L ? L.length : 128;
    for (let i = 0; i < len; i++) {
      const l = L ? Math.max(-1, Math.min(1, L[i])) : 0, r = R ? Math.max(-1, Math.min(1, R[i])) : 0;
      this.buf[this.n * 2] = l * 32767;
      this.buf[this.n * 2 + 1] = r * 32767;
      if (++this.n === 1920) {
        this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
        this.buf = new Int16Array(3840);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('vss-pcm-capture', PcmCapture);
`;

interface Channel {
  input: AudioNode;
  player?: AudioWorkletNode;
  volume: GainNode;
  toStream: GainNode;
  toMonitor: GainNode;
  meter: AnalyserNode;
  meterBuf: Float32Array<ArrayBuffer>;
}

interface Engine {
  ctx: AudioContext;
  /** Sum of everything that goes to the stream (after per-channel stream gains). */
  mixBus: GainNode;
  streamBus: MediaStreamAudioDestinationNode;
  /** Where monitored sources go: the speakers, or (engine) a bus sent to the studio windows. */
  monitorBus: AudioNode;
}

let engine: Engine | null = null;
let starting: Promise<Engine> | null = null;
const channels = new Map<string, Channel>();
export const MIC_CHANNEL = '__mic';

// ---- tiny observable for UI ----
let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
export const useAudioVersion = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => version);

export const audioState = (): 'off' | AudioContextState => engine?.ctx.state ?? 'off';

/** Creates/resumes the AudioContext. Must first run inside a user gesture. */
export function startAudio(): Promise<Engine> {
  if (engine) {
    if (engine.ctx.state === 'suspended') engine.ctx.resume().then(notify, () => {});
    return Promise.resolve(engine);
  }
  starting ??= (async () => {
    const ctx = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    ctx.onstatechange = notify;
    ctx.resume().catch(() => {});
    const mixBus = ctx.createGain();
    const streamBus = ctx.createMediaStreamDestination();
    mixBus.connect(streamBus);
    let monitorBus: AudioNode = ctx.destination;
    if (isEngine()) {
      monitorBus = ctx.createGain();
      const sink = ctx.createGain();
      sink.gain.value = 0;
      monitorBus.connect(sink).connect(ctx.destination);
    }
    engine = { ctx, mixBus, streamBus, monitorBus };
    notify();
    return engine;
  })();
  return starting;
}

/** Browsers only allow audio after a click/key press: hook the first one. */
export function enableAudioOnFirstGesture() {
  const go = () => {
    startAudio().catch(() => {});
    if (engine?.ctx.state === 'running') {
      window.removeEventListener('pointerdown', go, true);
      window.removeEventListener('keydown', go, true);
    }
  };
  window.addEventListener('pointerdown', go, true);
  window.addEventListener('keydown', go, true);
}

/** True when the context actually renders (some embedded/headless browsers report "running" but never advance). */
export async function audioRenders(e: Engine) {
  if (e.ctx.state !== 'running') await e.ctx.resume().catch(() => {});
  const t0 = e.ctx.currentTime;
  await new Promise((r) => setTimeout(r, 300));
  return e.ctx.currentTime > t0;
}

function makeChannel(e: Engine, input: AudioNode, player?: AudioWorkletNode): Channel {
  const { ctx } = e;
  const volume = ctx.createGain();
  const toStream = ctx.createGain();
  const toMonitor = ctx.createGain();
  const meter = ctx.createAnalyser();
  meter.fftSize = 1024;
  toStream.gain.value = 0;
  toMonitor.gain.value = 0;
  input.connect(volume);
  volume.connect(meter);
  volume.connect(toStream).connect(e.mixBus);
  volume.connect(toMonitor).connect(e.monitorBus);
  return { input, player, volume, toStream, toMonitor, meter, meterBuf: new Float32Array(meter.fftSize) };
}

function dropChannel(id: string) {
  const c = channels.get(id);
  if (!c) return;
  c.input.disconnect();
  c.volume.disconnect();
  c.toStream.disconnect();
  c.toMonitor.disconnect();
  c.player?.port.close();
  channels.delete(id);
  notify();
}

/**
 * Creates the mixer channel for a plugin and returns a MessagePort that feeds
 * its player directly on the audio thread (null if the engine isn't running or
 * the channel already exists).
 */
export function pluginAudioPort(layerId: string): MessagePort | null {
  if (!engine || engine.ctx.state !== 'running' || channels.has(layerId)) return null;
  const player = new AudioWorkletNode(engine.ctx, 'vss-pcm-player', { numberOfInputs: 0, outputChannelCount: [2] });
  channels.set(layerId, makeChannel(engine, player, player));
  const { port1, port2 } = new MessageChannel();
  player.port.postMessage({ pcmPort: port2 }, [port2]);
  notify();
  return port1;
}

/**
 * Routes a media layer's <video> through the mixer. Once connected, the
 * element's sound only reaches speakers/stream via its channel gains.
 * Returns false if the audio engine isn't running yet.
 */
export function attachMediaElement(layerId: string, el: HTMLMediaElement): boolean {
  if (!engine || engine.ctx.state !== 'running') return false;
  if (channels.has(layerId)) return true;
  // An element can only ever get one source node; reuse it if the channel is rebuilt.
  const holder = el as HTMLMediaElement & { __vssSource?: MediaElementAudioSourceNode };
  holder.__vssSource ??= engine.ctx.createMediaElementSource(el);
  channels.set(layerId, makeChannel(engine, holder.__vssSource));
  notify();
  return true;
}

export function onAudioChange(fn: () => void) {
  listeners.add(fn);
}

export const removePluginAudio = dropChannel;

export function attachMic(stream: MediaStream) {
  if (!engine) return;
  dropChannel(MIC_CHANNEL);
  channels.set(MIC_CHANNEL, makeChannel(engine, engine.ctx.createMediaStreamSource(stream)));
  notify();
}
export const detachMic = () => dropChannel(MIC_CHANNEL);

export const hasChannel = (id: string) => (isControl() ? remoteHasChannel(id) : channels.has(id));

/** Engine: the microphone of a studio window, as PCM chunks (Int16 stereo 48 kHz). */
export function pushRemoteMic(pcm: ArrayBuffer) {
  if (!engine || engine.ctx.state !== 'running') return;
  let c = channels.get(MIC_CHANNEL);
  if (!c?.player) {
    dropChannel(MIC_CHANNEL);
    const player = new AudioWorkletNode(engine.ctx, 'vss-pcm-player', { numberOfInputs: 0, outputChannelCount: [2] });
    c = makeChannel(engine, player, player);
    channels.set(MIC_CHANNEL, c);
    notify();
  }
  c.player!.port.postMessage(pcm, [pcm]);
}

/** Engine: peak level of every channel, for the studio windows' meters. */
export function allChannelLevels() {
  const out: Record<string, number> = {};
  for (const id of channels.keys()) out[id] = +localLevel(id).toFixed(3);
  return out;
}

/** Engine: sends the monitor mix as PCM chunks. Returns a stop function. */
export function captureMonitorMix(onPcm: (pcm: ArrayBuffer) => void): () => void {
  if (!engine) throw new Error('Audio engine not started.');
  return captureFrom(engine.monitorBus, onPcm);
}

/** Studio window (control mode): plays the engine's monitor mix on this computer's speakers. */
let monitorPlayer: AudioWorkletNode | null = null;
export function playRemoteMonitor(pcm: ArrayBuffer) {
  if (!engine || engine.ctx.state !== 'running') return;
  if (!monitorPlayer) {
    monitorPlayer = new AudioWorkletNode(engine.ctx, 'vss-pcm-player', { numberOfInputs: 0, outputChannelCount: [2] });
    monitorPlayer.connect(engine.ctx.destination);
  }
  monitorPlayer.port.postMessage(pcm, [pcm]);
}

/** Peak level of a channel after its volume, 0..1. */
export function channelLevel(id: string) {
  return isControl() ? remoteLevel(id) : localLevel(id);
}
function localLevel(id: string) {
  const c = channels.get(id);
  if (!c) return 0;
  c.meter.getFloatTimeDomainData(c.meterBuf);
  let peak = 0;
  for (const v of c.meterBuf) peak = Math.max(peak, Math.abs(v));
  return peak;
}

export function audioSettings(l: AudioLayer): { volume: number; muted: boolean; monitor: MonitorMode } {
  return { volume: l.volume ?? 1, muted: l.muted ?? false, monitor: l.monitor ?? 'off' };
}

function setGain(g: GainNode, v: number) {
  if (Math.abs(g.gain.value - v) > 0.001) g.gain.setTargetAtTime(v, g.context.currentTime, 0.015);
}

/** Called by the render loop every frame. */
export function updateAudioRouting(now: number) {
  if (!engine || !channels.size) return;
  const { project, transition } = getState();
  // How "on air" each layer is: 1 in the live scene, cross-fading during transitions.
  const weight = new Map<string, number>();
  const addLayers = (layers: Layer[], w: number) => {
    for (const l of layers) if (l.visible) weight.set(l.id, (weight.get(l.id) ?? 0) + w);
  };
  const add = (sceneId: string, w: number) => addLayers(project.scenes.find((s) => s.id === sceneId)?.layers ?? [], w);
  // Studio mode: what is on air is the frozen program copy.
  const onAir = project.studioMode && project.programScene ? project.programScene : null;
  if (transition) {
    const p = Math.min(1, Math.max(0, (now - transition.start) / transition.durationMs));
    if (onAir) addLayers(onAir.layers, 1 - p);
    else add(transition.fromId, 1 - p);
    add(transition.toId, p);
  } else if (onAir) addLayers(onAir.layers, 1);
  else add(project.liveSceneId, 1);

  const layers = new Map<string, Layer>();
  for (const sc of project.scenes) for (const l of sc.layers) layers.set(l.id, l);

  for (const [id, c] of channels) {
    if (id === MIC_CHANNEL) {
      const mic = project.mic ?? { volume: 1, muted: false };
      setGain(c.volume, mic.muted ? 0 : mic.volume);
      setGain(c.toStream, 1);
      setGain(c.toMonitor, 0); // never monitor the mic: feedback
      continue;
    }
    const l = layers.get(id);
    if (!l || (l.type !== 'plugin' && l.type !== 'media')) {
      dropChannel(id);
      continue;
    }
    const a = audioSettings(l);
    const w = Math.min(1, weight.get(id) ?? 0);
    setGain(c.volume, a.muted ? 0 : a.volume);
    setGain(c.toStream, a.monitor === 'only' ? 0 : w);
    setGain(c.toMonitor, a.monitor === 'off' ? 0 : w);
  }
}

/** Starts sending the stream mix as PCM chunks (Int16 stereo, 48 kHz). Returns a stop function. */
export function captureStreamMix(onPcm: (pcm: ArrayBuffer) => void): () => void {
  if (!engine) throw new Error('Audio engine not started.');
  return captureFrom(engine.mixBus, onPcm);
}

function captureFrom(bus: AudioNode, onPcm: (pcm: ArrayBuffer) => void): () => void {
  if (!engine) throw new Error('Audio engine not started.');
  const { ctx } = engine;
  const mixBus = bus;
  const cap = new AudioWorkletNode(ctx, 'vss-pcm-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
  const sink = ctx.createGain();
  sink.gain.value = 0; // keeps the capture node pulled by the graph, inaudibly
  mixBus.connect(cap);
  cap.connect(sink).connect(ctx.destination);
  cap.port.onmessage = (e) => onPcm(e.data);
  return () => {
    cap.port.onmessage = null;
    mixBus.disconnect(cap);
    cap.disconnect();
    sink.disconnect();
  };
}

export const streamBusTrack = () => engine?.streamBus.stream.getAudioTracks()[0] ?? null;

/** Debug helper: jitter-buffer counters of a plugin channel. */
export function debugPlayerStats(id: string): Promise<unknown> {
  const c = channels.get(id);
  if (!c?.player) return Promise.resolve(null);
  return new Promise((resolve) => {
    c.player!.port.onmessage = (e) => resolve(e.data);
    c.player!.port.postMessage('stats');
  });
}

/** Debug helper: current gain values per channel. */
export const debugChannels = () =>
  [...channels].map(([id, c]) => ({ id, volume: c.volume.gain.value, stream: c.toStream.gain.value, monitor: c.toMonitor.gain.value }));
