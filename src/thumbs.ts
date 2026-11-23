/**
 * Small live pictures of every scene for the scenes list. Drawn by this window's
 * render loop when it makes the stream itself, or sent by the engine (a few
 * times a minute) when the engine does.
 */

const canvases = new Map<HTMLCanvasElement, string>();
const remote = new Map<string, ImageBitmap>();

function paint(canvas: HTMLCanvasElement, bmp: ImageBitmap) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
}

/** Registers a thumbnail canvas for a scene; returns an unregister function. */
export function attachThumb(canvas: HTMLCanvasElement, sceneId: string) {
  canvases.set(canvas, sceneId);
  const bmp = remote.get(sceneId);
  if (bmp) paint(canvas, bmp);
  return () => { canvases.delete(canvas); };
}

/** Window mode: the render loop draws these itself. */
export const thumbCanvases = () => canvases;

/** Control mode: a thumbnail from the engine. */
export function onRemoteThumb(sceneId: string, bmp: ImageBitmap) {
  remote.get(sceneId)?.close();
  remote.set(sceneId, bmp);
  for (const [c, id] of canvases) if (id === sceneId && c.isConnected) paint(c, bmp);
}
