import { useSyncExternalStore } from 'react';
import { isEngine } from './mode';
import {
  CANVAS_H, CANVAS_W, ORIENTATION, applyOrientation,
  type ActiveTransition, type Orientation, type Layer, type LayerPatch, type LayerType, type Project, type Scene,
} from './types';

export type Mode = 'studio' | 'insights';

export interface State {
  project: Project;
  loaded: boolean;
  selectedLayerId: string | null;
  transition: ActiveTransition | null;
  /** Studio window: the studio, or Insights (numbers). */
  mode: Mode;
  /**
   * The scene on the editable stage: Preview in studio mode, otherwise the live
   * scene. The engine draws it for the window and keeps its plugin pages awake.
   * (In the engine this comes from the window.)
   */
  targetSceneId: string;
}

const MODE_KEY = 'vss.mode';
const savedMode = (): Mode => {
  try { return localStorage.getItem(MODE_KEY) === 'insights' ? 'insights' : 'studio'; } catch { return 'studio'; }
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
let state: State = { project: first, loaded: false, selectedLayerId: null, transition: null, mode: 'studio', targetSceneId: first.liveSceneId };

/** The scene being edited: Preview in studio mode (like OBS), otherwise the live scene. */
const cloneScene = (sc: Scene): Scene => JSON.parse(JSON.stringify(sc));
/** What is on air: in studio mode the frozen copy taken at the last Transition. */
export const programScene = (p: Project): Scene => (p.studioMode && p.programScene ? p.programScene : findScene(p, p.liveSceneId));
/** Studio mode: is there anything in Preview that isn't on air yet? */
export const previewDiffers = (p: Project) =>
  p.previewSceneId !== p.liveSceneId || (p.studioMode && !!p.programScene && JSON.stringify(findScene(p, p.previewSceneId)) !== JSON.stringify(p.programScene));
export const editingSceneId = (p: Project) => (p.studioMode ? p.previewSceneId : p.liveSceneId);

/** Keeps targetSceneId on the scene being edited. */
function normalize(s: State): State {
  if (isEngine()) return s;
  const target = editingSceneId(s.project);
  return target === s.targetSceneId ? s : { ...s, targetSceneId: target };
}
const listeners = new Set<() => void>();

export const getState = () => state;
export function setState(fn: (s: State) => State) {
  const prev = state;
  state = fn(state);
  if (state === prev) return;
  state = normalize(state);
  applyOrientation(state.project.orientation);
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
      if (s.loaded) return isEngine() ? s : { ...s, mode: savedMode() }; // the scenes already came from the other windows (newer than the saved file)
      let project = saved?.scenes?.length ? saved : s.project;
      if (project.studioMode && !project.programScene) project = { ...project, programScene: cloneScene(findScene(project, project.liveSceneId)) };
      return { ...s, project, loaded: true, mode: isEngine() ? s.mode : savedMode() };
    });
  } catch {
    setState((s) => ({ ...s, loaded: true }));
  }
}

// ---- selectors ----
export const findScene = (p: Project, id: string) => p.scenes.find((s) => s.id === id) ?? p.scenes[0];

// ---- layer factory ----

/**
 * Moves a rectangle from one stage size to another (switching portrait ↔ landscape).
 * Both stages have the same area, so things keep their size; full-screen layers stay full,
 * full-width (or full-height) layers grow with the stage; everything is kept on the stage.
 */
export function remapRect(r: { x: number; y: number; w: number; h: number }, fw: number, fh: number, tw: number, th: number) {
  const fullW = r.w >= fw - 2 && r.x <= 2, fullH = r.h >= fh - 2 && r.y <= 2;
  if (fullW && fullH) return { x: 0, y: 0, w: tw, h: th, k: 1 };
  let k = fullW ? tw / fw : fullH ? th / fh : 1;
  k = Math.min(k, tw / r.w, th / r.h);
  const w = Math.round(r.w * k), h = Math.round(r.h * k);
  const cx = ((r.x + r.w / 2) / fw) * tw, cy = ((r.y + r.h / 2) / fh) * th;
  const x = Math.round(Math.min(Math.max(0, cx - w / 2), tw - w));
  const y = Math.round(Math.min(Math.max(0, cy - h / 2), th - h));
  return { x, y, w, h, k };
}
function remapLayer(l: Layer, fw: number, fh: number, tw: number, th: number): Layer {
  const { k, ...rect } = remapRect(l, fw, fh, tw, th);
  if (l.type !== 'text' || k === 1) return { ...l, ...rect } as Layer;
  return { ...l, ...rect, fontSize: Math.round(l.fontSize * k), padding: Math.round(l.padding * k), radius: Math.round(l.radius * k) };
}
const stageSize = (o: Orientation) => (o === 'landscape' ? [1920, 1080] : [1080, 1920]) as [number, number];

/** A new layer: laid out for the vertical stage, then fitted to the current one. */
export function makeLayer(type: LayerType): Layer {
  const l = makePortraitLayer(type);
  return ORIENTATION === 'portrait' ? l : remapLayer(l, 1080, 1920, CANVAS_W, CANVAS_H);
}
function makePortraitLayer(type: LayerType): Layer {
  const CANVAS_W = 1080, CANVAS_H = 1920;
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
        // The clear band under YouTube's live badge: games sit below it, the caption and chat at the bottom.
        ...base, type, x: 60, y: 170, w: 960, h: 130, text: 'Your text here',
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
  /** Studio mode: load the scene into Preview. Otherwise: switch to it on air with the transition. */
  selectScene(id: string) {
    setState((s) => ({ ...s, selectedLayerId: null }));
    if (state.project.studioMode) updateProject((p) => ({ ...p, previewSceneId: id }));
    else actions.transitionTo(id);
  },
  setStudioMode(on: boolean) {
    setState((s) => ({ ...s, selectedLayerId: null }));
    updateProject((p) => ({ ...p, studioMode: on, previewSceneId: p.liveSceneId, programScene: on ? cloneScene(findScene(p, p.liveSceneId)) : undefined }));
  },
  /** Studio mode: puts the Preview scene on air with the chosen transition (OBS's Transition button). */
  transitionPreview() {
    actions.transitionTo(state.project.previewSceneId);
  },
  /** Puts a scene on air right away (Go live's opening scene, the games' "put on air"). */
  putOnAir(id: string) {
    actions.transitionTo(id);
  },
  addScene() {
    const sc: Scene = { id: uid(), name: `Scene ${state.project.scenes.length + 1}`, layers: [] };
    updateProject((p) => ({ ...p, scenes: [...p.scenes, sc] }));
    actions.selectScene(sc.id);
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
    updateProject((p) => ({ ...p, scenes: p.scenes.filter((s) => s.id !== id), previewSceneId: p.previewSceneId === id ? p.liveSceneId : p.previewSceneId }));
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
    // Studio mode: Transition also puts edits of the scene already on air live.
    if (fromId === toId && !project.studioMode) return;
    if (kind === 'cut' || durationMs <= 0) {
      updateProject((p) => ({ ...p, liveSceneId: toId, programScene: p.studioMode ? cloneScene(findScene(p, toId)) : undefined }));
      return;
    }
    setState((s) => ({ ...s, transition: { fromId, toId, kind, durationMs, start: performance.now() } }));
  },
  finishTransition() {
    const t = state.transition;
    if (!t) return;
    setState((s) => ({ ...s, transition: null, project: { ...s.project, liveSceneId: t.toId, programScene: s.project.studioMode ? cloneScene(findScene(s.project, t.toId)) : undefined } }));
  },
  /** select: false when the layer is added for you (starting a game), so the panel you're in stays put. */
  /** Portrait (9:16) or landscape (16:9): every scene's layers are moved to fit the new stage. */
  setOrientation(o: Orientation) {
    const from = state.project.orientation ?? 'portrait';
    if (from === o) return;
    const [fw, fh] = stageSize(from), [tw, th] = stageSize(o);
    const sc = (s: Scene): Scene => ({ ...s, layers: s.layers.map((l) => remapLayer(l, fw, fh, tw, th)) });
    updateProject((p) => ({ ...p, orientation: o, scenes: p.scenes.map(sc), programScene: p.programScene && sc(p.programScene) }));
  },
  addLayer(type: LayerType, patch?: LayerPatch, sceneId = editingSceneId(state.project), { select = true }: { select?: boolean } = {}) {
    let layer = { ...makeLayer(type), ...patch } as Layer;
    if (layer.w > CANVAS_W || layer.h > CANVAS_H || layer.x + layer.w > CANVAS_W || layer.y + layer.h > CANVAS_H) {
      const { k: _k, ...r } = remapRect(layer, CANVAS_W, CANVAS_H, CANVAS_W, CANVAS_H); // keep a preset (a game's size) on the stage
      layer = { ...layer, ...r } as Layer;
    }
    updateScene(sceneId, (sc) => ({ ...sc, layers: [...sc.layers, layer] }));
    if (select) setState((s) => ({ ...s, selectedLayerId: layer.id }));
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
  /** Moves a layer of the scene being edited to a position in its stack (0 = bottom, drawn first). */
  reorderLayer(id: string, toIndex: number) {
    updateScene(editingSceneId(state.project), (sc) => {
      const from = sc.layers.findIndex((l) => l.id === id);
      if (from < 0) return sc;
      const layers = [...sc.layers];
      const [l] = layers.splice(from, 1);
      layers.splice(Math.max(0, Math.min(toIndex, layers.length)), 0, l);
      return { ...sc, layers };
    });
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
