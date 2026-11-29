export type Orientation = 'portrait' | 'landscape';
/** The stage size: 1080×1920 (vertical) or 1920×1080 (landscape). Live bindings: they follow the project. */
export let CANVAS_W = 1080;
export let CANVAS_H = 1920;
export let ORIENTATION: Orientation = 'portrait';
export function applyOrientation(o: Orientation | undefined) {
  const next: Orientation = o === 'landscape' ? 'landscape' : 'portrait';
  if (next === ORIENTATION) return false;
  ORIENTATION = next;
  [CANVAS_W, CANVAS_H] = next === 'landscape' ? [1920, 1080] : [1080, 1920];
  return true;
}
export const FPS = 30;

export type Fit = 'cover' | 'contain' | 'stretch';
export type LayerType = Layer['type'];

interface LayerBase {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number; // 0..1
  visible: boolean;
  locked: boolean;
}

export interface CameraLayer extends LayerBase {
  type: 'camera';
  deviceId: string; // '' = system default; 'dev:<id>' = another device's camera (a phone), through the engine
  /** For a phone's camera: front ('user') or back ('environment'). */
  facing?: 'user' | 'environment';
  fit: Fit;
  mirror: boolean;
}

export interface ScreenLayer extends LayerBase {
  type: 'screen';
  fit: Fit;
}

export interface ImageLayer extends LayerBase {
  type: 'image';
  src: string;
  fit: Fit;
}

export interface TextLayer extends LayerBase {
  type: 'text';
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  align: 'left' | 'center' | 'right';
  backgroundOn: boolean;
  background: string;
  padding: number;
  radius: number;
  shadow: boolean;
}

/** A web page rendered by the backend's headless browser (like an OBS browser source). */
export interface PluginLayer extends LayerBase {
  type: 'plugin';
  /** Built-in plugin id (served from /plugins/<id>/), or '' for a custom URL. */
  pluginId: string;
  /** Built-in plugin settings, passed as URL query parameters. */
  params: Record<string, string>;
  /** Custom URL (used when pluginId is ''). */
  url: string;
  transparent: boolean;
  css: string;
  /** Audio (older saved layers may lack these; read through audioSettings()). */
  volume?: number; // 0..1
  muted?: boolean;
  /** OBS-style monitoring: off = stream only, only = hear it but don't stream, both. */
  monitor?: MonitorMode;
}

export type MonitorMode = 'off' | 'only' | 'both';

/**
 * Video from a link (Twitch, YouTube, Kick, .m3u8, .mp4 …) or an uploaded file,
 * decoded by the browser and drawn directly (like OBS's Media Source).
 */
export interface MediaLayer extends LayerBase {
  type: 'media';
  /** Link resolved by the backend (yt-dlp) and repackaged as local HLS. */
  url: string;
  /** Uploaded video file (/uploads/…); used when url is empty. */
  file: string;
  fit: Fit;
  loop: boolean;
  volume?: number;
  muted?: boolean;
  monitor?: MonitorMode;
}

/** A chat game drawn by the studio itself (smooth at full frame rate, no headless browser). */
export interface GameLayer extends LayerBase {
  type: 'game';
  game: 'cards';
  /** Background color ('' = transparent, e.g. the card machine over your camera). */
  background: string;
}

export type Layer = CameraLayer | ScreenLayer | ImageLayer | TextLayer | PluginLayer | MediaLayer | GameLayer;
/** Layers that make sound and appear in the audio mixer. */
export type AudioLayer = PluginLayer | MediaLayer;
/** Any subset of fields from any layer type; applied with a merge. */
export type LayerPatch = Partial<Omit<CameraLayer, 'type' | 'id'>> &
  Partial<Omit<ScreenLayer, 'type' | 'id'>> &
  Partial<Omit<ImageLayer, 'type' | 'id'>> &
  Partial<Omit<TextLayer, 'type' | 'id'>> &
  Partial<Omit<PluginLayer, 'type' | 'id'>> &
  Partial<Omit<MediaLayer, 'type' | 'id'>> &
  Partial<Omit<GameLayer, 'type' | 'id'>>;

export interface Scene {
  id: string;
  name: string;
  /** Bottom-most first; the last layer is drawn on top. */
  layers: Layer[];
}

export type TransitionKind = 'cut' | 'fade' | 'slide';

export interface Project {
  version: 1;
  scenes: Scene[];
  liveSceneId: string;
  previewSceneId: string;
  studioMode: boolean;
  /**
   * Studio mode: what is on air, frozen. Program shows this copy, so editing a scene in
   * Preview (even the same scene) changes nothing on air until Transition.
   */
  programScene?: Scene;
  transition: { kind: TransitionKind; durationMs: number };
  /** 'portrait' (9:16, the default) or 'landscape' (16:9). */
  orientation?: Orientation;
  /** Microphone mixer settings (optional for older projects). */
  mic?: { volume: number; muted: boolean };
}

export interface ActiveTransition {
  fromId: string;
  toId: string;
  kind: Exclude<TransitionKind, 'cut'>;
  start: number;
  durationMs: number;
}
