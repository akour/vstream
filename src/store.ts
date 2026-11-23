import { useSyncExternalStore } from 'react';
import { isEngine } from './mode';
import {
  CANVAS_H, CANVAS_W,
  type ActiveTransition, type Layer, type LayerPatch, type LayerType, type Project, type Scene,
} from './types';

export type Mode = 'edit' | 'control' | 'insights';

export interface State {
  project: Project;
  loaded: boolean;
  selectedLayerId: string | null;
  transition: ActiveTransition | null;
  /** Studio window: Edit (build scenes), Control (run the show), Insights (numbers). */
  mode: Mode;
  /** The scene open in Edit mode (not necessarily the one on air). */
  editSceneId: string;
  /**
   * The scene shown next to the program: the edited scene in Edit mode, the
   * "Next" scene in Control mode. The engine draws it for the window and keeps
   * its plugin pages awake. (In the engine this comes from the window.)
   */
  targetSceneId: string;
}

const MODE_KEY = 'vss.mode';
const savedMode = (): Mode => {
  try { const m = localStorage.getItem(MODE_KEY); return m === 'control' || m === 'insights' ? m : 'edit'; } catch { return 'edit'; }
};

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

const first = defaultProject();
let state: State = { project: first, loaded: false, selectedLayerId: null, transition: null, mode: 'edit', editSceneId: first.liveSceneId, targetSceneId: first.liveSceneId };

/** Keeps editSceneId pointing at a real scene and targetSceneId in line with the mode. */
function normalize(s: State): State {
  const has = (id: string) => s.project.scenes.some((sc) => sc.id === id);
  let next = s;
  if (!has(next.editSceneId)) next = { ...next, editSceneId: next.project.liveSceneId };
  if (!isEngine()) {
    const target = next.mode === 'control' ? next.project.previewSceneId : next.editSceneId;
    if (target !== next.targetSceneId) next = { ...next, targetSceneId: target };
  }
  return next;
}
const listeners = new Set<() => void>();

export const getState = () => state;
export function setState(fn: (s: State) => State) {
  const prev = state;
  state = fn(state);
  if (state === prev) return;
  state = normalize(state);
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
    setState((s) => {
      const project = saved?.scenes?.length ? saved : s.project;
      return { ...s, project, loaded: true, mode: isEngine() ? s.mode : savedMode(), editSceneId: project.liveSceneId };
    });
  } catch {
    setState((s) => ({ ...s, loaded: true }));
  }
}

// ---- selectors ----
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
  setMode(mode: Mode) {
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* per-window convenience */ }
    setState((s) => ({ ...s, mode, selectedLayerId: null }));
  },
  /** Edit mode: open a scene on the stage. */
  editScene(id: string) {
    setState((s) => ({ ...s, editSceneId: id, selectedLayerId: null }));
  },
  /** Control mode: make a scene the next one (Take puts it on air). */
  cue(id: string) {
    updateProject((p) => ({ ...p, previewSceneId: id }));
  },
  /** Puts the next scene on air with the chosen transition; the scene that was on air becomes next. */
  take() {
    const { liveSceneId, previewSceneId } = state.project;
    if (previewSceneId === liveSceneId || state.transition) return;
    actions.transitionTo(previewSceneId);
    updateProject((p) => ({ ...p, previewSceneId: liveSceneId }));
  },
  /** Puts any scene on air right away (from Edit mode or a double-click). */
  putOnAir(id: string) {
    const { liveSceneId } = state.project;
    if (id === liveSceneId) return;
    if (state.transition) actions.finishTransition();
    actions.transitionTo(id);
    updateProject((p) => ({ ...p, previewSceneId: p.previewSceneId === id ? liveSceneId : p.previewSceneId }));
  },
  addScene() {
    const sc: Scene = { id: uid(), name: `Scene ${state.project.scenes.length + 1}`, layers: [] };
    updateProject((p) => ({ ...p, scenes: [...p.scenes, sc] }));
    setState((s) => ({ ...s, editSceneId: sc.id, selectedLayerId: null }));
    return sc;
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
    return copy;
  },
  renameScene(id: string, name: string) {
    updateScene(id, (sc) => ({ ...sc, name }));
  },
  deleteScene(id: string) {
    const p = state.project;
    if (p.scenes.length <= 1 || id === p.liveSceneId) return;
    updateProject((p) => {
      const scenes = p.scenes.filter((s) => s.id !== id);
      const fallback = scenes.find((s) => s.id !== p.liveSceneId) ?? scenes[0];
      return { ...p, scenes, previewSceneId: p.previewSceneId === id ? fallback.id : p.previewSceneId };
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
  addLayer(type: LayerType, patch?: LayerPatch, sceneId = state.editSceneId) {
    const layer = { ...makeLayer(type), ...patch } as Layer;
    updateScene(sceneId, (sc) => ({ ...sc, layers: [...sc.layers, layer] }));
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
    updateProject((p) => ({ ...p, scenes: p.scenes.map((sc) => (sc.layers.some((l) => l.id === id) ? { ...sc, layers: sc.layers.filter((l) => l.id !== id) } : sc)) }));
    setState((s) => ({ ...s, selectedLayerId: s.selectedLayerId === id ? null : s.selectedLayerId }));
  },
  /** dir +1 = toward the top of the stack (drawn later). */
  moveLayer(id: string, dir: -1 | 1) {
    updateScene(state.editSceneId, (sc) => {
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
