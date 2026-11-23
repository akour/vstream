import { useSyncExternalStore } from 'react';
import { isEngine } from './mode';
import {
  CANVAS_H, CANVAS_W,
  type ActiveTransition, type Layer, type LayerPatch, type LayerType, type Project, type Scene,
} from './types';

export interface State {
  project: Project;
  loaded: boolean;
  selectedLayerId: string | null;
  transition: ActiveTransition | null;
}

export const uid = () => Math.random().toString(36).slice(2, 10);
const NAMES: Record<LayerType, string> = { camera: 'Camera', screen: 'Screen', image: 'Image', text: 'Text', plugin: 'Plugin', media: 'Media', game: 'Fan Cards' };

function defaultProject(): Project {
  const scene: Scene = {
    id: uid(),
    name: 'Main',
    layers: [makeLayer('camera'), { ...makeLayer('text'), text: 'Welcome to the stream!' } as Layer],
  };
  return {
    version: 1,
    scenes: [scene],
    liveSceneId: scene.id,
    previewSceneId: scene.id,
    studioMode: false,
    transition: { kind: 'fade', durationMs: 400 },
  };
}

let state: State = { project: defaultProject(), loaded: false, selectedLayerId: null, transition: null };
const listeners = new Set<() => void>();

export const getState = () => state;
export function setState(fn: (s: State) => State) {
  const prev = state;
  state = fn(state);
  if (state === prev) return;
  if (state.loaded && state.project !== prev.project) scheduleSave();
  listeners.forEach((l) => l());
}
export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

// ---- persistence (local backend) ----
let saveTimer: number | undefined;
function scheduleSave() {
  if (isEngine()) return; // the engine follows the studio windows; it never saves
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    fetch('/api/project', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state.project),
    }).catch((e) => console.warn('Saving project failed', e));
  }, 400);
}

export async function loadProject() {
  try {
    const saved = (await (await fetch('/api/project')).json()) as Project | null;
    setState((s) => ({ ...s, project: saved?.scenes?.length ? saved : s.project, loaded: true }));
  } catch {
    setState((s) => ({ ...s, loaded: true }));
  }
}

// ---- selectors ----
export const editingSceneId = (p: Project) => (p.studioMode ? p.previewSceneId : p.liveSceneId);
export const findScene = (p: Project, id: string) => p.scenes.find((s) => s.id === id) ?? p.scenes[0];

// ---- layer factory ----

export function makeLayer(type: LayerType): Layer {
  const base = { id: uid(), name: NAMES[type], opacity: 1, visible: true, locked: false };
  switch (type) {
    case 'camera':
      return { ...base, type, x: 0, y: 0, w: CANVAS_W, h: CANVAS_H, deviceId: '', fit: 'cover', mirror: false };
    case 'screen':
      return { ...base, type, x: 0, y: 360, w: CANVAS_W, h: 608, fit: 'contain' };
    case 'image':
      return { ...base, type, x: 240, y: 660, w: 600, h: 600, src: '', fit: 'contain' };
    case 'text':
      return {
        ...base, type, x: 90, y: 1480, w: 900, h: 180, text: 'Your text here',
        fontFamily: 'Inter, system-ui, sans-serif', fontSize: 64, fontWeight: 800, color: '#ffffff',
        align: 'center', backgroundOn: true, background: '#000000aa', padding: 24, radius: 28, shadow: true,
      };
    case 'plugin':
      return { ...base, type, x: 0, y: 660, w: CANVAS_W, h: 600, pluginId: '', params: {}, url: '', transparent: true, css: '' };
    case 'media':
      return { ...base, type, x: 0, y: 656, w: CANVAS_W, h: 608, url: '', file: '', fit: 'contain', loop: true };
    case 'game':
      return { ...base, type, x: 0, y: 0, w: CANVAS_W, h: CANVAS_H, game: 'cards', background: '' };
  }
}

// ---- actions ----
function updateProject(fn: (p: Project) => Project) {
  setState((s) => ({ ...s, project: fn(s.project) }));
}

function updateScene(sceneId: string, fn: (sc: Scene) => Scene) {
  updateProject((p) => ({ ...p, scenes: p.scenes.map((sc) => (sc.id === sceneId ? fn(sc) : sc)) }));
}

export const actions = {
  addScene() {
    const sc: Scene = { id: uid(), name: `Scene ${state.project.scenes.length + 1}`, layers: [] };
    updateProject((p) => ({ ...p, scenes: [...p.scenes, sc] }));
    actions.selectScene(sc.id);
  },
  duplicateScene(id: string) {
    const src = findScene(state.project, id);
    const copy: Scene = { id: uid(), name: `${src.name} copy`, layers: src.layers.map((l) => ({ ...l, id: uid() })) };
    updateProject((p) => {
      const i = p.scenes.findIndex((s) => s.id === id);
      const scenes = [...p.scenes];
      scenes.splice(i + 1, 0, copy);
      return { ...p, scenes };
    });
  },
  renameScene(id: string, name: string) {
    updateScene(id, (sc) => ({ ...sc, name }));
  },
  deleteScene(id: string) {
    const p = state.project;
    if (p.scenes.length <= 1 || id === p.liveSceneId) return;
    updateProject((p) => {
      const scenes = p.scenes.filter((s) => s.id !== id);
      return { ...p, scenes, previewSceneId: p.previewSceneId === id ? p.liveSceneId : p.previewSceneId };
    });
  },
  moveScene(id: string, dir: -1 | 1) {
    updateProject((p) => {
      const i = p.scenes.findIndex((s) => s.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= p.scenes.length) return p;
      const scenes = [...p.scenes];
      [scenes[i], scenes[j]] = [scenes[j], scenes[i]];
      return { ...p, scenes };
    });
  },
  /** Studio mode: load into preview. Otherwise: transition straight to live. */
  selectScene(id: string) {
    setState((s) => ({ ...s, selectedLayerId: null }));
    if (state.project.studioMode) updateProject((p) => ({ ...p, previewSceneId: id }));
    else actions.transitionTo(id);
  },
  setStudioMode(on: boolean) {
    updateProject((p) => ({ ...p, studioMode: on, previewSceneId: p.liveSceneId }));
  },
  setTransition(kind: Project['transition']['kind'], durationMs?: number) {
    updateProject((p) => ({ ...p, transition: { kind, durationMs: durationMs ?? p.transition.durationMs } }));
  },
  transitionTo(toId: string) {
    const { project, transition: running } = state;
    if (running) actions.finishTransition(); // jump to the end of any transition in progress
    const fromId = state.project.liveSceneId;
    const { kind, durationMs } = project.transition;
    if (fromId === toId) return;
    if (kind === 'cut' || durationMs <= 0) {
      updateProject((p) => ({ ...p, liveSceneId: toId }));
      return;
    }
    setState((s) => ({ ...s, transition: { fromId, toId, kind, durationMs, start: performance.now() } }));
  },
  finishTransition() {
    const t = state.transition;
    if (!t) return;
    setState((s) => ({ ...s, transition: null, project: { ...s.project, liveSceneId: t.toId } }));
  },
  goLive() {
    actions.transitionTo(state.project.previewSceneId);
  },

  addLayer(type: LayerType, patch?: LayerPatch) {
    const layer = { ...makeLayer(type), ...patch } as Layer;
    updateScene(editingSceneId(state.project), (sc) => ({ ...sc, layers: [...sc.layers, layer] }));
    setState((s) => ({ ...s, selectedLayerId: layer.id }));
    return layer;
  },
  /** Layer ids are unique across scenes, so this works for any scene (e.g. from the mixer). */
  updateLayer(id: string, patch: LayerPatch) {
    updateProject((p) => ({
      ...p,
      scenes: p.scenes.map((sc) =>
        sc.layers.some((l) => l.id === id)
          ? { ...sc, layers: sc.layers.map((l) => (l.id === id ? ({ ...l, ...patch } as Layer) : l)) }
          : sc,
      ),
    }));
  },
  removeLayer(id: string) {
    updateScene(editingSceneId(state.project), (sc) => ({ ...sc, layers: sc.layers.filter((l) => l.id !== id) }));
    setState((s) => ({ ...s, selectedLayerId: s.selectedLayerId === id ? null : s.selectedLayerId }));
  },
  /** dir +1 = toward the top of the stack (drawn later). */
  moveLayer(id: string, dir: -1 | 1) {
    updateScene(editingSceneId(state.project), (sc) => {
      const i = sc.layers.findIndex((l) => l.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= sc.layers.length) return sc;
      const layers = [...sc.layers];
      [layers[i], layers[j]] = [layers[j], layers[i]];
      return { ...sc, layers };
    });
  },
  setMic(patch: Partial<{ volume: number; muted: boolean }>) {
    updateProject((p) => ({ ...p, mic: { volume: 1, muted: false, ...p.mic, ...patch } }));
  },
  selectLayer(id: string | null) {
    setState((s) => ({ ...s, selectedLayerId: id }));
  },
};
