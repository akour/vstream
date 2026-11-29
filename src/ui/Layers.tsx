import { useEffect, useRef, useState } from 'react';
import { cameraError, isSharing, listDevices, retryCamera, startScreenShare, stopScreenShare, useMediaVersion } from '../media';
import { mediaStatus, reloadMedia, useMediaSourcesVersion } from '../mediaSources';
import { loadCatalog, pluginStatus, reloadPlugin, usePluginsVersion, type PluginInfo } from '../plugins';
import { actions, editingSceneId, findScene, useStore } from '../store';
import { isControl } from '../mode';
import { DEV_PREFIX, deviceName, knownDevices, myDevice, myDeviceName, remoteCamStatus, useRemoteCams } from '../remoteCam';
import { CANVAS_H, CANVAS_W, type Fit, type Layer, type LayerPatch, type MediaLayer, type PluginLayer } from '../types';
import { Field, Icon, Seg, Switch, toast, useLocal, useOutside, type IconName } from './kit';

/* ---------- what can be added ---------- */
export type SourceKey = 'media' | 'text' | 'camera' | 'screen' | 'image' | 'plugin' | 'trivia' | 'cards' | 'first' | 'boss';
export const TYPE_ICON: Record<SourceKey, IconName> = { media: 'video', text: 'text', camera: 'camera', screen: 'screen', image: 'image', plugin: 'globe', trivia: 'trivia', cards: 'cards', first: 'first', boss: 'boss' };
export const TYPE_LABEL: Record<SourceKey, string> = { media: 'Video link', text: 'Text', camera: 'Camera', screen: 'Screen share', image: 'Image', plugin: 'Web page', trivia: 'Trivia', cards: 'Fan Cards', first: 'Which Came First?', boss: 'Boss Raid' };
const DESC: Record<SourceKey, string> = {
  media: 'A Twitch, YouTube or Kick link, or a file', camera: 'This phone or computer\'s camera', screen: 'A window or screen of this computer',
  text: 'Titles, calls to action, labels', image: 'PNG, JPG, GIF, WebP or SVG', plugin: 'Widgets (ticker, alerts) or any web page',
  trivia: 'Chat answers A–D for points', first: 'Chat votes on which came first', boss: 'Chat fights a giant boss together', cards: 'A trading card for each chatter',
};
const SOURCE_GROUPS: [string, SourceKey[]][] = [['Sources', ['media', 'camera', 'screen', 'text', 'image', 'plugin']], ['Chat games', ['trivia', 'first', 'boss', 'cards']]];
export const QUICK_ADD: SourceKey[] = ['media', 'text', 'camera', 'trivia', 'cards'];

export function addSource(key: SourceKey, sceneId?: string, opts?: { select?: boolean }) {
  if (key === 'cards') return actions.addLayer('game', { game: 'cards', name: 'Fan Cards', background: '' }, sceneId, opts);
  if (key === 'first') {
    return actions.addLayer('plugin', { pluginId: 'first', name: 'Which Came First?', params: { a: '#4f8bff', b: '#ff5f8f', idle: 'teaser' }, w: 1000, h: 1180, x: Math.round((CANVAS_W - 1000) / 2), y: 320, transparent: true }, sceneId, opts);
  }
  if (key === 'boss') {
    return actions.addLayer('plugin', { pluginId: 'boss', name: 'Boss Raid', params: { idle: 'teaser' }, w: 1000, h: 1180, x: Math.round((CANVAS_W - 1000) / 2), y: 320, transparent: true }, sceneId, opts);
  }
  if (key === 'trivia') {
    return actions.addLayer('plugin', { pluginId: 'trivia', name: 'Trivia', params: { accent: '#6d8bff', idle: 'teaser' }, w: 1000, h: 1180, x: Math.round((CANVAS_W - 1000) / 2), y: 320, transparent: true }, sceneId, opts);
  }
  // With the engine, a new camera is this device's own (a phone, or the laptop's webcam), sent over the network.
  if (key === 'camera' && isControl()) return actions.addLayer('camera', { deviceId: DEV_PREFIX + myDevice, facing: 'user', name: myDeviceName().startsWith('Phone') ? 'Phone camera' : 'Camera' }, sceneId, opts);
  return actions.addLayer(key, key === 'media' ? { name: 'Video link' } : key === 'plugin' ? { name: 'Web page' } : undefined, sceneId, opts);
}
export function layerKey(l: Layer): SourceKey {
  if (l.type === 'game') return 'cards';
  if (l.type === 'plugin') return l.pluginId === 'trivia' || l.pluginId === 'first' || l.pluginId === 'boss' ? l.pluginId : 'plugin';
  return l.type;
}

/* ---------- layers list ---------- */
interface RowDrag {
  /** Starts a drag from this row (whole row with a mouse, the grip with touch or pen). */
  start: (e: React.PointerEvent, id: string, fromGrip: boolean) => void;
  dragging: boolean;
  /** The drop line is drawn above this row (or below the last one). */
  dropAbove: boolean;
  dropBelow: boolean;
}

function LayerRow({ l, drag, onMove }: { l: Layer; drag: RowDrag; onMove: (dir: -1 | 1) => void }) {
  const sel = useStore((s) => s.selectedLayerId === l.id);
  const cls = `layer-row${sel ? ' sel' : ''}${l.visible ? '' : ' hidden'}${drag.dragging ? ' dragging' : ''}${drag.dropAbove ? ' drop-above' : ''}${drag.dropBelow ? ' drop-below' : ''}`;
  return (
    <li className={cls} data-layer={l.id} onPointerDown={(e) => drag.start(e, l.id, false)}>
      <span className="layer-grip" onPointerDown={(e) => { e.stopPropagation(); drag.start(e, l.id, true); }} title="Drag to reorder" aria-hidden="true"><Icon n="grip" s={14} /></span>
      <button className="layer-hit" onClick={() => !dragJustEnded() && actions.selectLayer(sel ? null : l.id)} aria-pressed={sel}
        title="Drag to reorder (Alt + ↑/↓ with the keyboard)"
        onKeyDown={(e) => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); onMove(e.key === 'ArrowUp' ? 1 : -1); } }}>
        <span className="layer-ico"><Icon n={TYPE_ICON[layerKey(l)]} s={15} /></span><span className="layer-name">{l.name}</span>
      </button>
      <button className="icon-btn" onClick={() => actions.updateLayer(l.id, { visible: !l.visible })} aria-label={(l.visible ? 'Hide ' : 'Show ') + l.name} title={l.visible ? 'Hide' : 'Show'}><Icon n={l.visible ? 'eye' : 'eyeOff'} s={16} /></button>
      <button className={`icon-btn${l.locked ? ' on' : ''}`} onClick={() => actions.updateLayer(l.id, { locked: !l.locked })} aria-label={(l.locked ? 'Unlock ' : 'Lock ') + l.name} title={l.locked ? 'Unlock' : 'Lock'}><Icon n={l.locked ? 'lock' : 'unlock'} s={16} /></button>
      <button className="icon-btn danger row-del" onClick={() => { actions.removeLayer(l.id); toast(`Removed ${l.name}`); }} aria-label={`Remove ${l.name}`} title="Remove (Delete)"><Icon n="trash" s={16} /></button>
    </li>
  );
}

// A drag that just ended must not also count as a click on the row.
let dragEndedAt = 0;
const dragJustEnded = () => performance.now() - dragEndedAt < 250;

/** Drag rows to reorder them. The list shows the top of the stack first. */
function useLayerDrag(list: Layer[], listRef: React.RefObject<HTMLUListElement | null>) {
  const [state, setState] = useState<{ id: string; over: number } | null>(null);
  function start(e: React.PointerEvent, id: string, fromGrip: boolean) {
    if (e.button !== 0) return;
    if (!fromGrip && e.pointerType !== 'mouse') return; // touch: only the grip, so the list still scrolls
    if (!fromGrip && (e.target as HTMLElement).closest('.icon-btn')) return;
    const from = list.findIndex((l) => l.id === id);
    const y0 = e.clientY;
    let active = false;
    let over = from;
    const rows = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[data-layer]') ?? [])];
    const move = (ev: PointerEvent) => {
      if (!active) {
        if (Math.abs(ev.clientY - y0) < 5) return;
        active = true;
        document.body.classList.add('dragging-layer');
      }
      ev.preventDefault();
      // Insertion point: before the first row whose middle is below the pointer.
      const rs = rows();
      over = rs.findIndex((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
      if (over < 0) over = rs.length;
      setState({ id, over });
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      document.body.classList.remove('dragging-layer');
      setState(null);
      if (!active) return;
      dragEndedAt = performance.now();
      const to = over > from ? over - 1 : over; // final position in the list
      if (to !== from) actions.reorderLayer(id, list.length - 1 - to); // list is top-first; layers are bottom-first
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  return (l: Layer, i: number): RowDrag => {
    const showLine = state && state.over !== list.findIndex((x) => x.id === state.id) && state.over !== list.findIndex((x) => x.id === state.id) + 1;
    return {
      start,
      dragging: state?.id === l.id,
      dropAbove: Boolean(showLine && state!.over === i),
      dropBelow: Boolean(showLine && state!.over === list.length && i === list.length - 1),
    };
  };
}

export function LayersPanel() {
  const scene = useStore((s) => findScene(s.project, editingSceneId(s.project)));
  const [adding, setAdding] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setAdding(false), adding);
  const list = [...scene.layers].reverse();
  const listRef = useRef<HTMLUListElement>(null);
  const rowDrag = useLayerDrag(list, listRef);
  return (
    <section className="sec layers" aria-label="Layers">
      <div className="sec-head">
        <span className="label" title="The top of the list is drawn on top">Layers</span>
        <div className="add-wrap" ref={ref}>
          <button className="btn sm primary" onClick={() => setAdding(!adding)} aria-expanded={adding}><Icon n="plus" s={15} />Add</button>
          {adding && (
            <div className="menu add-menu" role="menu">
              {SOURCE_GROUPS.map(([title, keys]) => (
                <div key={title} role="group" aria-label={title}>
                  <div className="menu-label">{title}</div>
                  {keys.map((k) => (
                    <button key={k} role="menuitem" className="menu-item" onClick={() => { addSource(k); setAdding(false); }}>
                      <span className="menu-ico"><Icon n={TYPE_ICON[k]} s={17} /></span><span><strong>{TYPE_LABEL[k]}</strong><small>{DESC[k]}</small></span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {list.length ? <ul className="layer-list" ref={listRef}>{list.map((l, i) => <LayerRow key={l.id} l={l} drag={rowDrag(l, i)} onMove={(dir) => actions.moveLayer(l.id, dir)} />)}</ul> : <p className="muted small">Nothing in {scene.name} yet. Add a video link, text, your camera or a game.</p>}
    </section>
  );
}

/* ---------- properties ---------- */
function Num({ id, label, value, onChange, min }: { id: string; label: string; value: number; onChange: (v: number) => void; min?: number }) {
  return (
    <label className="num-f" htmlFor={id}><span>{label}</span>
      <input id={id} type="number" value={Math.round(value)} min={min} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onChange(min != null ? Math.max(min, v) : v); }} />
    </label>
  );
}
function FitSeg({ value, onChange }: { value: Fit; onChange: (f: Fit) => void }) {
  return <Seg size="sm full" value={value} label="Fit" onChange={onChange} options={[['cover', 'Fill'], ['contain', 'Fit'], ['stretch', 'Stretch']]} />;
}
const FONTS: [string, string][] = [['Inter, system-ui, sans-serif', 'Sans'], ['Georgia, serif', 'Serif'], ['"Impact", "Arial Black", sans-serif', 'Impact'], ['"Courier New", monospace', 'Mono'], ['"Comic Sans MS", "Comic Neue", cursive', 'Comic']];
const SWATCHES = ['#ffffff', '#0b0d12', '#ff4646', '#f5b544', '#35d49a', '#2f7bff', '#c084fc', '#ffe9a8'];
function Swatches({ value, onChange, label }: { value: string; onChange: (c: string) => void; label: string }) {
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      {SWATCHES.map((c) => <button key={c} type="button" role="radio" aria-checked={value.toLowerCase().startsWith(c)} aria-label={c} className={`sw${value.toLowerCase().startsWith(c) ? ' on' : ''}`} style={{ background: c }} onClick={() => onChange(c)} />)}
      <label className="sw custom" title="Any color"><input type="color" value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: any color`} /></label>
    </div>
  );
}
async function upload(file: File) {
  const res = await fetch('/api/uploads', { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'Upload failed.');
  return json.url as string;
}
const VIDEO_SITE = /^https?:\/\/([\w-]+\.)?(twitch\.tv|youtube\.com|youtu\.be|kick\.com)\//i;
function mediaLinkFor(url: string) {
  try {
    const u = new URL(url);
    const channel = u.hostname === 'player.twitch.tv' && u.searchParams.get('channel');
    if (channel) return `https://www.twitch.tv/${channel}`;
    const video = u.hostname === 'player.twitch.tv' && u.searchParams.get('video');
    if (video) return `https://www.twitch.tv/videos/${video.replace(/^v/, '')}`;
    const embed = /youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/.exec(url);
    if (embed) return `https://www.youtube.com/watch?v=${embed[1]}`;
  } catch { /* not a URL */ }
  return url;
}

function MediaFields({ layer, set }: { layer: MediaLayer; set: (p: LayerPatch) => void }) {
  useMediaSourcesVersion();
  const [url, setUrl] = useState(layer.url);
  const [busy, setBusy] = useState('');
  useEffect(() => setUrl(layer.url), [layer.id, layer.url]);
  const st = mediaStatus(layer.id);
  const label: Record<string, string> = { idle: layer.url || layer.file ? 'Starting…' : 'No video yet', resolving: 'Opening the link…', running: `Playing${st.live ? ' (live)' : ''}`, playing: 'Playing the file', ended: 'The video ended', error: st.error || 'Could not play it' };
  const apply = () => { const v = url.trim(); if (v !== layer.url) set({ url: v, file: v ? '' : layer.file }); };
  return (
    <>
      <form className="field" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <span className="field-l">Video link</span>
        <div className="input-row">
          <input id={`url-${layer.id}`} value={url} placeholder="https://www.twitch.tv/channel" inputMode="url" autoComplete="off" onChange={(e) => setUrl(e.target.value)} onBlur={apply} aria-label="Video link" />
          <button className="btn sm" type="button" onClick={() => reloadMedia(layer.id)} disabled={!layer.url} title="Reconnect"><Icon n="refresh" s={15} /></button>
        </div>
        <span className={st.state === 'error' ? 'field-err' : 'field-h'}>{label[st.state]}{st.title && st.state === 'running' ? ` · ${st.title}` : ''}</span>
      </form>
      <Field label="…or a video file" hint={busy || 'MP4, WebM or MOV'}>
        <input className="file" type="file" accept="video/mp4,video/webm,video/quicktime" aria-label="Video file" onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy('Uploading…');
          try { set({ file: await upload(file), url: '', name: file.name.replace(/\.[^.]+$/, '') }); setBusy(''); } catch (err) { setBusy((err as Error).message); }
        }} />
      </Field>
      <Field label="Fit"><FitSeg value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
      {!layer.url && layer.file && <div className="opt-row"><span>Loop the file</span><Switch on={layer.loop} onChange={(loop) => set({ loop })} label="Loop" /></div>}
    </>
  );
}

function PluginFields({ layer, set }: { layer: PluginLayer; set: (p: LayerPatch) => void }) {
  usePluginsVersion();
  const [catalog, setCatalog] = useState<PluginInfo[]>([]);
  const [url, setUrl] = useState(layer.url);
  const [css, setCss] = useState(layer.css);
  useEffect(() => { loadCatalog().then(setCatalog); }, []);
  useEffect(() => { setUrl(layer.url); setCss(layer.css); }, [layer.id, layer.url, layer.css]);
  const info = catalog.find((p) => p.id === layer.pluginId);
  const st = pluginStatus(layer.id);
  function choose(id: string) {
    const p = catalog.find((x) => x.id === id);
    if (!p) return set({ pluginId: '', name: 'Web page' });
    const w = Math.min(CANVAS_W, p.width);
    set({ pluginId: p.id, params: Object.fromEntries(p.params.map((x) => [x.key, x.default])), name: p.name, w, h: p.height, x: Math.round((CANVAS_W - w) / 2), transparent: p.transparent });
  }
  const status = st.state === 'error' ? st.error : st.state === 'ready' ? `Showing${st.title ? `: ${st.title}` : ''}` : st.state === 'loading' ? 'Loading…' : st.state === 'empty' ? 'No page yet' : 'Connecting…';
  return (
    <>
      <Field label="Widget" hint={info?.description}>
        <select id={`pl-${layer.id}`} value={layer.pluginId} onChange={(e) => choose(e.target.value)} aria-label="Widget">
          <option value="">Custom web page…</option>
          {catalog.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      {info?.params.map((prm) => {
        const value = layer.params[prm.key] ?? prm.default;
        const update = (v: string) => set({ params: { ...layer.params, [prm.key]: v } });
        return (
          <Field key={prm.key} label={prm.label}>
            {prm.type === 'select'
              ? <select value={value} onChange={(e) => update(e.target.value)} aria-label={prm.label}>{prm.options?.map((o) => <option key={o} value={o}>{o}</option>)}</select>
              : prm.type === 'color'
                ? <Swatches value={value} onChange={update} label={prm.label} />
                : <input type={prm.type} value={value} onChange={(e) => update(e.target.value)} aria-label={prm.label} />}
          </Field>
        );
      })}
      {!layer.pluginId && (
        <Field label="Address">
          <input value={url} placeholder="https://… (alerts, widgets, your own page)" inputMode="url" onChange={(e) => setUrl(e.target.value)}
            onBlur={() => url !== layer.url && set({ url })} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} aria-label="Web page address" />
        </Field>
      )}
      <div className="opt-row"><span>Transparent background</span><Switch on={layer.transparent} onChange={(transparent) => set({ transparent })} label="Transparent background" /></div>
      <details className="more"><summary>Custom CSS</summary>
        <textarea rows={3} value={css} placeholder="body { zoom: 1.2 }" spellCheck={false} onChange={(e) => setCss(e.target.value)} onBlur={() => css !== layer.css && set({ css })} aria-label="Custom CSS" />
      </details>
      <div className="btn-row"><button className="btn sm" onClick={() => reloadPlugin(layer.id)}><Icon n="refresh" s={15} />Reload page</button></div>
      {!layer.pluginId && VIDEO_SITE.test(layer.url.replace('player.twitch.tv', 'www.twitch.tv')) && (
        <div className="note warn"><Icon n="warn" s={16} /><div>Video sites are choppy as web pages.{' '}
          <button className="link" onClick={() => {
            const { id: _id, type: _t, pluginId: _p, params: _pr, transparent: _tr, css: _c, ...keep } = layer;
            actions.removeLayer(layer.id);
            const m = actions.addLayer('media');
            actions.updateLayer(m.id, { ...keep, url: mediaLinkFor(layer.url), fit: 'cover', loop: false });
          }}>Turn it into a Video link (smooth)</button></div></div>
      )}
      <p className={st.state === 'error' ? 'field-err' : 'field-h'}>{status}{st.warning ? ` · Page error: ${st.warning}` : ''}</p>
    </>
  );
}

function useDevices(kind: MediaDeviceKind, key: unknown) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => { listDevices(kind).then(setDevices).catch(() => setDevices([])); }, [kind, key]);
  return devices;
}

function TypeFields({ layer, set }: { layer: Layer; set: (p: LayerPatch) => void }) {
  const mediaVersion = useMediaVersion();
  useRemoteCams();
  const cams = useDevices('videoinput', mediaVersion);
  const [busy, setBusy] = useState('');
  switch (layer.type) {
    case 'plugin': return <PluginFields layer={layer} set={set} />;
    case 'media': return <MediaFields layer={layer} set={set} />;
    case 'game':
      return (
        <>
          <div className="tips"><span>Each viewer's first message prints their trading card; typing “card” prints another after a cooldown. Members, mods and you get a colored frame.</span><span>Turn the machine on and off in Games → Fan Cards.</span></div>
          <div className="opt-row"><span>Background</span><Switch on={!!layer.background} onChange={(v) => set({ background: v ? '#0d1022' : '' })} label="Background" /></div>
          {!!layer.background && <Swatches value={layer.background} onChange={(background) => set({ background })} label="Background color" />}
        </>
      );
    case 'camera': {
      // With the vStream engine, cameras come from the devices running the studio (this phone, the laptop…).
      if (isControl()) {
        const remote = layer.deviceId.startsWith(DEV_PREFIX) ? layer.deviceId.slice(DEV_PREFIX.length) : '';
        const devs = knownDevices();
        const st = remote ? remoteCamStatus(remote) : '';
        const name = remote ? deviceName(remote) : '';
        const line = !remote ? 'Pick the device whose camera to show.'
          : st === 'live' ? `Live from ${name}.` : st === 'waiting' || !st ? `Waiting for ${name}: keep vStream open on it.`
          : st === 'connecting' || st === 'new' || st === 'connected' ? `Connecting to ${name}…` : st === 'failed' ? `Couldn't connect to ${name}. Same Wi-Fi or Tailscale on both?` : st;
        return (
          <>
            <Field label="Camera" hint="Its camera turns on only while this layer is in the stream. Keep vStream open on that device.">
              <select value={layer.deviceId} onChange={(e) => set({ deviceId: e.target.value })} aria-label="Camera">
                {!remote && <option value={layer.deviceId}>Choose a device…</option>}
                {devs.map((d) => <option key={d.dev} value={DEV_PREFIX + d.dev}>{d.dev === myDevice ? `This device (${d.name})` : `${d.name}${d.online ? '' : ' · offline'}`}</option>)}
                {remote && !devs.some((d) => d.dev === remote) && <option value={layer.deviceId}>A device that is offline</option>}
              </select>
            </Field>
            {remote && <Field label="Lens"><Seg size="sm full" value={layer.facing ?? 'user'} label="Lens" onChange={(facing) => set({ facing })} options={[['user', 'Front (selfie)'], ['environment', 'Back']]} /></Field>}
            <p className={st && !['live', 'waiting', 'connecting', 'new', 'connected'].includes(st) ? 'field-err' : 'field-h'}>{line}</p>
            <Field label="Fit"><FitSeg value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
            <div className="opt-row"><span>Mirror</span><Switch on={layer.mirror} onChange={(mirror) => set({ mirror })} label="Mirror" /></div>
          </>
        );
      }
      const err = cameraError(layer.deviceId);
      return (
        <>
          <Field label="Camera">
            <select value={layer.deviceId} onChange={(e) => set({ deviceId: e.target.value })} aria-label="Camera">
              <option value="">System default</option>
              {cams.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </select>
          </Field>
          <Field label="Fit"><FitSeg value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
          <div className="opt-row"><span>Mirror</span><Switch on={layer.mirror} onChange={(mirror) => set({ mirror })} label="Mirror" /></div>
          {err && <p className="field-err">{err} <button className="link" onClick={() => retryCamera(layer.deviceId)}>Try again</button></p>}
        </>
      );
    }
    case 'screen': {
      const sharing = isSharing(layer.id);
      return (
        <>
          <div className="btn-row">
            <button className="btn sm primary" onClick={() => startScreenShare(layer.id).catch(() => {})}>{sharing ? 'Change what you share' : 'Share a screen'}</button>
            {sharing && <button className="btn sm" onClick={() => stopScreenShare(layer.id)}>Stop</button>}
          </div>
          <p className="field-h">Screen shares need picking again after the studio reloads.</p>
          <Field label="Fit"><FitSeg value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
        </>
      );
    }
    case 'image':
      return (
        <>
          <Field label="Image file" hint={busy || 'PNG, JPG, GIF, WebP or SVG'}>
            <input className="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" aria-label="Image file" onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setBusy('Uploading…');
              try { set({ src: await upload(file), name: file.name.replace(/\.[^.]+$/, '') }); setBusy(''); } catch (err) { setBusy((err as Error).message); }
            }} />
          </Field>
          <Field label="Fit"><FitSeg value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
        </>
      );
    case 'text': {
      const alpha = parseInt(layer.background.slice(7, 9) || 'ff', 16);
      return (
        <>
          <Field label="Text"><textarea rows={2} value={layer.text} onChange={(e) => set({ text: e.target.value })} aria-label="Text" /></Field>
          <div className="grid2">
            <Field label="Font"><select value={layer.fontFamily} onChange={(e) => set({ fontFamily: e.target.value })} aria-label="Font">{FONTS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></Field>
            <Field label="Weight"><select value={layer.fontWeight} onChange={(e) => set({ fontWeight: +e.target.value })} aria-label="Weight">{[400, 600, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}</select></Field>
          </div>
          <Field label="Size" aside={<span className="mono">{layer.fontSize}px</span>}><input type="range" min={12} max={240} value={layer.fontSize} onChange={(e) => set({ fontSize: +e.target.value })} aria-label="Size" /></Field>
          <Field label="Align"><Seg size="sm full" value={layer.align} label="Align" onChange={(align) => set({ align })} options={[['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} /></Field>
          <Field label="Color"><Swatches value={layer.color} onChange={(color) => set({ color })} label="Text color" /></Field>
          <div className="opt-row"><span>Shadow</span><Switch on={layer.shadow} onChange={(shadow) => set({ shadow })} label="Shadow" /></div>
          <div className="opt-row"><span>Background</span><Switch on={layer.backgroundOn} onChange={(backgroundOn) => set({ backgroundOn })} label="Background" /></div>
          {layer.backgroundOn && (
            <>
              <Swatches value={layer.background} onChange={(c) => set({ background: c.slice(0, 7) + (layer.background.slice(7, 9) || 'ff') })} label="Background color" />
              <Field label="Background opacity" aside={<span className="mono">{Math.round((alpha / 255) * 100)}%</span>}>
                <input type="range" min={0} max={255} value={alpha} onChange={(e) => set({ background: layer.background.slice(0, 7) + (+e.target.value).toString(16).padStart(2, '0') })} aria-label="Background opacity" />
              </Field>
              <div className="grid2">
                <Field label="Corners" aside={<span className="mono">{layer.radius}</span>}><input type="range" min={0} max={200} value={layer.radius} onChange={(e) => set({ radius: +e.target.value })} aria-label="Corner radius" /></Field>
                <Field label="Padding" aside={<span className="mono">{layer.padding}</span>}><input type="range" min={0} max={200} value={layer.padding} onChange={(e) => set({ padding: +e.target.value })} aria-label="Padding" /></Field>
              </div>
            </>
          )}
        </>
      );
    }
  }
}

export function PropsPanel() {
  const layer = useStore((s) => findScene(s.project, editingSceneId(s.project)).layers.find((l) => l.id === s.selectedLayerId));
  if (!layer) return <SceneProps />;
  const set = (p: LayerPatch) => actions.updateLayer(layer.id, p);
  return (
    <section className="sec props" aria-label="Properties">
      <div className="sec-head">
        <span className="label">{TYPE_LABEL[layerKey(layer)]}</span>
      </div>
      <div className="form">
        <Field label="Name"><input value={layer.name} onChange={(e) => set({ name: e.target.value })} aria-label="Layer name" /></Field>
        <TypeFields layer={layer} set={set} />
        <Field label="Position and size" hint={`In stage pixels (${CANVAS_W} × ${CANVAS_H})`}>
          <div className="grid4">
            <Num id={`x-${layer.id}`} label="X" value={layer.x} onChange={(x) => set({ x })} />
            <Num id={`y-${layer.id}`} label="Y" value={layer.y} onChange={(y) => set({ y })} />
            <Num id={`w-${layer.id}`} label="W" value={layer.w} min={10} onChange={(w) => set({ w })} />
            <Num id={`h-${layer.id}`} label="H" value={layer.h} min={10} onChange={(h) => set({ h })} />
          </div>
        </Field>
        <div className="btn-row">
          <button className="btn sm" onClick={() => set({ x: 0, y: 0, w: CANVAS_W, h: CANVAS_H })}>Fill</button>
          <button className="btn sm" onClick={() => set({ x: Math.round((CANVAS_W - layer.w) / 2) })}>Center ↔</button>
          <button className="btn sm" onClick={() => set({ y: Math.round((CANVAS_H - layer.h) / 2) })}>Center ↕</button>
        </div>
        <Field label="Opacity" aside={<span className="mono">{Math.round(layer.opacity * 100)}%</span>}><input type="range" min={0} max={1} step={0.01} value={layer.opacity} onChange={(e) => set({ opacity: +e.target.value })} aria-label="Opacity" /></Field>
      </div>
    </section>
  );
}

function SceneProps() {
  const scene = useStore((s) => findScene(s.project, editingSceneId(s.project)));
  const [tipsOpen, setTipsOpen] = useLocal('vss.editTips', true); // open until you close it once
  return (
    <section className="sec props" aria-label="Scene">
      <div className="sec-head"><span className="label">Scene</span></div>
      <div className="form">
        <Field label="Name"><input value={scene.name} onChange={(e) => actions.renameScene(scene.id, e.target.value)} aria-label="Scene name" /></Field>
        <div className="btn-row">
          <button className="btn sm" onClick={() => { actions.duplicateScene(scene.id); toast(`Duplicated ${scene.name}`); }}><Icon n="copy" s={15} />Duplicate</button>
        </div>
        <details className="more" open={tipsOpen} onToggle={(e) => setTipsOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary>Editing on the stage</summary>
          <div className="tips">
            <span>Click a layer to select it. Drag to move, drag a handle to resize (Shift keeps the shape). Layers snap to the center and edges; hold Alt to place freely.</span>
            <span>Arrow keys nudge by 1 px, Shift + arrows by 10 px. Delete removes the layer. Press ? for all shortcuts.</span>
          </div>
        </details>
      </div>
    </section>
  );
}
