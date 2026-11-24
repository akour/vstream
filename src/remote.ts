import { TAG_EDIT, TAG_PROGRAM, TAG_THUMB, onControl, onControlBinary } from './control';
import { onRemoteThumb } from './thumbs';
import type { MediaStatus } from './mediaSources';
import type { PluginStatus } from './plugins';

/**
 * Studio window side of the engine (control mode): the engine's preview
 * pictures, source statuses and audio levels, as the views, Inspector and
 * mixer need them.
 */

const frames: Record<'program' | 'edit', ImageBitmap | null> = { program: null, edit: null };
let version = 0;
export const remoteVersion = () => version;
export const remoteFrame = (kind: 'program' | 'edit') => frames[kind];

let pluginStatuses: Record<string, PluginStatus> = {};
let mediaStatuses: Record<string, MediaStatus> = {};
let levels: Record<string, number> = {};
let channels: string[] = [];
export const remotePluginStatus = (id: string): PluginStatus => pluginStatuses[id] ?? { state: 'connecting' };
export const remoteMediaStatus = (id: string): MediaStatus => mediaStatuses[id] ?? { state: 'idle' };
export const remoteLevel = (id: string) => levels[id] ?? 0;
export const remoteHasChannel = (id: string) => channels.includes(id);

const listeners = new Set<() => void>();
export function onRemoteSources(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }

let started = false;
export function startRemote() {
  if (started) return;
  started = true;
  const pending: Record<number, number> = {};
  onControlBinary((tag, data) => {
    if (tag === TAG_THUMB) {
      const n = data[0];
      const id = new TextDecoder().decode(data.subarray(1, 1 + n));
      createImageBitmap(new Blob([data.slice(1 + n)], { type: 'image/jpeg' })).then((bmp) => onRemoteThumb(id, bmp)).catch(() => {});
      return;
    }
    if (tag !== TAG_PROGRAM && tag !== TAG_EDIT) return;
    const seq = (pending[tag] = (pending[tag] ?? 0) + 1);
    createImageBitmap(new Blob([data.slice()])) // WebP or JPEG: the decoder reads the format from the data
      .then((bmp) => {
        if (seq !== pending[tag]) return bmp.close(); // a newer picture already arrived
        const kind = tag === TAG_PROGRAM ? 'program' : 'edit';
        frames[kind]?.close();
        frames[kind] = bmp;
        version++;
      })
      .catch(() => {});
  });
  onControl((msg) => {
    if (msg.type === 'sources') {
      pluginStatuses = msg.plugins || {};
      mediaStatuses = msg.media || {};
      listeners.forEach((l) => l());
    } else if (msg.type === 'levels') {
      levels = msg.levels || {};
      channels = msg.channels || [];
    }
  });
}
