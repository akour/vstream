import { useSyncExternalStore } from 'react';

/**
 * Live media behind layers. Streams can't be saved in the project, so they are
 * (re)acquired at runtime: cameras on demand by device id (shared between
 * layers), screen shares only after a click (browsers require a user gesture).
 */

let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
export function useMediaVersion() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => version,
  );
}

function makeVideo(stream: MediaStream) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = stream;
  v.play().catch(() => {});
  return v;
}
const ready = (v?: HTMLVideoElement) => (v && v.readyState >= 2 && v.videoWidth > 0 ? v : null);

// ---- cameras ----
interface CamEntry { video?: HTMLVideoElement; stream?: MediaStream; error?: string }
const cams = new Map<string, CamEntry>();

export function cameraVideo(deviceId: string): HTMLVideoElement | null {
  const key = deviceId || 'default';
  let e = cams.get(key);
  if (!e) {
    const entry: CamEntry = {};
    cams.set(key, (e = entry));
    navigator.mediaDevices
      .getUserMedia({
        video: {
          deviceId: deviceId ? { exact: deviceId } : undefined,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      })
      .then((stream) => {
        entry.stream = stream;
        entry.video = makeVideo(stream);
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          cams.delete(key);
          notify();
        });
        notify();
      })
      .catch((err: Error) => {
        entry.error = err.name === 'NotAllowedError' ? 'Camera permission was denied.' : err.message;
        notify();
      });
  }
  return ready(e.video);
}
export const cameraError = (deviceId: string) => cams.get(deviceId || 'default')?.error;
export function retryCamera(deviceId: string) {
  cams.delete(deviceId || 'default');
  notify();
}

// ---- screen shares (one per layer) ----
const screens = new Map<string, { video: HTMLVideoElement; stream: MediaStream }>();

export async function startScreenShare(layerId: string) {
  stopScreenShare(layerId);
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
  screens.set(layerId, { stream, video: makeVideo(stream) });
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    screens.delete(layerId);
    notify();
  });
  notify();
}
export function stopScreenShare(layerId: string) {
  screens.get(layerId)?.stream.getTracks().forEach((t) => t.stop());
  if (screens.delete(layerId)) notify();
}
export const screenVideo = (layerId: string) => ready(screens.get(layerId)?.video);
export const isSharing = (layerId: string) => screens.has(layerId);

// ---- images ----
const images = new Map<string, HTMLImageElement>();
export function image(src: string): HTMLImageElement | null {
  if (!src) return null;
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.onload = notify;
    img.src = src;
    images.set(src, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

// ---- devices ----
export async function listDevices(kind: MediaDeviceKind) {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === kind && d.deviceId);
}
