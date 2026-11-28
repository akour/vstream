import { useSyncExternalStore } from 'react';
import { onControl, onControlOpen, sendControl } from './control';

/**
 * Cameras of other devices (a phone, the laptop) in the engine's stream.
 *
 * Every studio window is a device with an id (kept in this browser) and a name. A camera layer
 * set to "dev:<id>" shows that device's camera: the engine asks for it ("rtcWant", every 2 s,
 * while a layer draws it), and the device sends its camera over WebRTC straight to the engine
 * (offer/answer and ICE go through the control channel). Like a local camera, it switches on
 * only while it's needed and off a few seconds after.
 *
 * No STUN/TURN: the phone and the engine reach each other on the home network or over Tailscale.
 */

export const DEV_PREFIX = 'dev:';
export type Facing = 'user' | 'environment';
export interface Device { dev: string; name: string; online: boolean }

// ---- this device ----
function storedId() {
  try {
    let id = localStorage.getItem('vss.device');
    if (!id) { id = Math.random().toString(36).slice(2, 10); localStorage.setItem('vss.device', id); }
    return id;
  } catch { return 'tmp' + Math.random().toString(36).slice(2, 8); }
}
export const myDevice = storedId();
export function myDeviceName() {
  const ua = navigator.userAgent;
  const model = /Android[^;)]*;\s*([^;)]+?)(?:\s+Build|\))/.exec(ua)?.[1];
  if (/Android|iPhone|iPad/.test(ua)) return model && model !== 'K' ? `Phone (${model})` : 'Phone';
  return 'Computer';
}

// ---- devices and statuses, for the studio windows ----
let devices: Device[] = [];
let camStatus: Record<string, string> = {};
let micOwnerDev = '';
let version = 0;
const listeners = new Set<() => void>();
const notify = () => { version++; listeners.forEach((l) => l()); };
export const useRemoteCams = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => version);
export const knownDevices = () => devices;
export const deviceName = (dev: string) => (dev === myDevice ? `This device (${myDeviceName()})` : devices.find((d) => d.dev === dev)?.name ?? 'A device that is offline');
export const remoteCamStatus = (dev: string) => camStatus[dev] || '';
export const micOwner = () => micOwnerDev;

// ---- the sending side (any studio window) ----
interface Share { pc: RTCPeerConnection; stream: MediaStream; facing: Facing; error?: string }
let share: Share | null = null;
let starting = false;
let lastWanted = 0;
const STOP_AFTER_MS = 8000;

function stopShare() {
  if (!share) return;
  share.stream.getTracks().forEach((t) => t.stop());
  share.pc.close();
  share = null;
  sendControl({ type: 'rtc', to: 'engine', dev: myDevice, kind: 'bye' });
  notify();
}
/** This device is sending its camera right now (the app keeps the screen on meanwhile). */
export const isSharingCamera = () => !!share;

async function startShare(facing: Facing) {
  if (starting) return;
  starting = true;
  try {
    stopShare();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      });
    } catch (e) {
      const err = (e as Error).name === 'NotAllowedError' ? `Camera permission denied on ${myDeviceName()}.` : `${myDeviceName()}: ${(e as Error).message}`;
      sendControl({ type: 'rtc', to: 'engine', dev: myDevice, kind: 'error', error: err });
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: [] });
    const track = stream.getVideoTracks()[0];
    track.contentHint = 'motion';
    const sender = pc.addTrack(track, stream);
    pc.onicecandidate = (e) => { if (e.candidate) sendControl({ type: 'rtc', to: 'engine', dev: myDevice, kind: 'ice', candidate: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && share?.pc === pc) {
        share.stream.getTracks().forEach((t) => t.stop());
        share = null; // the next "want" from the engine starts it again
        notify();
      }
    };
    share = { pc, stream, facing };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    try { // a sharp picture without flooding the Wi-Fi
      const p = sender.getParameters();
      p.encodings = [{ ...(p.encodings?.[0] || {}), maxBitrate: 2_500_000, maxFramerate: 30 }];
      await sender.setParameters(p);
    } catch { /* not supported: browser default */ }
    sendControl({ type: 'rtc', to: 'engine', dev: myDevice, kind: 'offer', sdp: offer.sdp, name: myDeviceName() });
    notify();
  } finally {
    starting = false;
  }
}

/** Studio windows: announce this device, send its camera when the engine asks, follow statuses. */
export function startRemoteCamSender() {
  onControlOpen(() => sendControl({ type: 'hello', dev: myDevice, name: myDeviceName() }));
  onControl((msg) => {
    if (msg.type === 'devices') { devices = msg.list || []; notify(); return; }
    if (msg.type === 'micOwner') { micOwnerDev = msg.dev || ''; notify(); return; }
    if (msg.type === 'sources') { camStatus = msg.cams || {}; notify(); return; }
    if (msg.type === 'rtcWant') {
      const w = (msg.want as { dev: string; facing: Facing }[] | undefined)?.find((x) => x.dev === myDevice);
      if (!w) return;
      lastWanted = Date.now();
      if (!share || share.facing !== w.facing) void startShare(w.facing);
      return;
    }
    if (msg.type === 'rtc' && msg.to === myDevice && share) {
      if (msg.kind === 'answer') void share.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp }).catch(() => {});
      else if (msg.kind === 'ice' && msg.candidate) void share.pc.addIceCandidate(msg.candidate).catch(() => {});
      else if (msg.kind === 'restart') stopShare(); // the engine lost it: the next want starts over
    }
  });
  setInterval(() => { if (share && Date.now() - lastWanted > STOP_AFTER_MS) stopShare(); }, 1000);
  window.addEventListener('pagehide', stopShare);
}

// ---- the receiving side (the engine) ----
interface Peer { pc: RTCPeerConnection; video?: HTMLVideoElement; name: string; state: string }
const peers = new Map<string, Peer>();
const wants = new Map<string, { facing: Facing; usedAt: number }>();
const errors = new Map<string, string>();
const WANT_IDLE_MS = 5000;

const ready = (v?: HTMLVideoElement) => (v && v.readyState >= 2 && v.videoWidth > 0 ? v : null);

/** Engine: the picture of device `dev`'s camera, asking for it if needed. */
export function remoteCameraVideo(dev: string, facing: Facing = 'user'): HTMLVideoElement | null {
  const w = wants.get(dev);
  if (!w || w.facing !== facing) { wants.set(dev, { facing, usedAt: Date.now() }); sendWants(); }
  else w.usedAt = Date.now();
  return ready(peers.get(dev)?.video);
}
const engineNames = new Map<string, string>();
export function remoteCameraText(dev: string) {
  if (errors.get(dev)) return errors.get(dev)!;
  const p = peers.get(dev);
  const name = p?.name || engineNames.get(dev) || 'the device';
  if (!p) return engineNames.has(dev) ? `Waiting for ${name}'s camera…` : 'Open vStream on that device to use its camera';
  return p.state === 'connected' ? 'Starting the picture…' : `Connecting to ${name}…`;
}

function sendWants() {
  const now = Date.now();
  for (const [dev, w] of wants) if (now - w.usedAt > WANT_IDLE_MS) { wants.delete(dev); closePeer(dev); }
  sendControl({ type: 'rtcWant', want: [...wants].map(([dev, w]) => ({ dev, facing: w.facing })) });
}
function closePeer(dev: string) {
  const p = peers.get(dev);
  if (!p) return;
  p.pc.close();
  peers.delete(dev);
}

/** Engine: statuses for the studio windows (sent with the other source statuses). */
export function remoteCamStatuses() {
  const out: Record<string, string> = {};
  for (const dev of wants.keys()) {
    const p = peers.get(dev);
    out[dev] = errors.get(dev) || (p ? (ready(p.video) ? 'live' : p.state) : 'waiting');
  }
  return out;
}

export function startRemoteCamReceiver() {
  onControl((msg) => {
    if (msg.type === 'devices') { for (const d of (msg.list || []) as Device[]) if (d.online) engineNames.set(d.dev, d.name); else engineNames.delete(d.dev); return; }
    if (msg.type !== 'rtc' || msg.to !== 'engine' || !msg.dev) return;
    const dev = String(msg.dev);
    if (msg.kind === 'error') { errors.set(dev, String(msg.error || 'Camera problem')); closePeer(dev); return; }
    if (msg.kind === 'bye') { closePeer(dev); return; }
    if (msg.kind === 'offer') {
      errors.delete(dev);
      closePeer(dev);
      const pc = new RTCPeerConnection({ iceServers: [] });
      const peer: Peer = { pc, name: String(msg.name || ''), state: 'connecting' };
      peers.set(dev, peer);
      pc.ontrack = (e) => {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.srcObject = e.streams[0] || new MediaStream([e.track]);
        v.play().catch(() => {});
        peer.video = v;
      };
      pc.onicecandidate = (e) => { if (e.candidate) sendControl({ type: 'rtc', to: dev, kind: 'ice', candidate: e.candidate.toJSON() }); };
      pc.onconnectionstatechange = () => {
        peer.state = pc.connectionState;
        if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && peers.get(dev) === peer) {
          peers.delete(dev);
          sendControl({ type: 'rtc', to: dev, kind: 'restart' });
        }
      };
      void (async () => {
        await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendControl({ type: 'rtc', to: dev, kind: 'answer', sdp: answer.sdp });
      })().catch((e) => console.error('[engine] phone camera', e));
      return;
    }
    if (msg.kind === 'ice' && msg.candidate) void peers.get(dev)?.pc.addIceCandidate(msg.candidate).catch(() => {});
  });
  setInterval(sendWants, 2000);
}
