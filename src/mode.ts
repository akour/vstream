/**
 * Where the stream is made:
 *  - 'engine':  this page IS the vStream engine (a hidden browser the backend runs).
 *               It draws, mixes and streams; it has no UI.
 *  - 'control': the studio window while the engine runs on the backend. It edits
 *               scenes and shows the engine's picture; it draws and encodes nothing.
 *  - 'window':  the older way: this window draws, mixes and streams by itself.
 */
export type Mode = 'engine' | 'control' | 'window';

const params = new URLSearchParams(location.search);
export const ENGINE_TOKEN = params.get('engine') || '';

let mode: Mode = ENGINE_TOKEN ? 'engine' : 'window';
export const getMode = () => mode;
export const isEngine = () => mode === 'engine';
export const isControl = () => mode === 'control';

/** Asks the backend which way it runs (call once before rendering). */
export async function detectMode() {
  if (ENGINE_TOKEN) return mode;
  try {
    const s = await fetch('/api/settings').then((r) => r.json());
    mode = s.engine === 'window' ? 'window' : 'control';
  } catch {
    mode = 'window';
  }
  return mode;
}
