import { useEffect, useState, type ReactNode } from 'react';
import { cameraError, isSharing, listDevices, retryCamera, startScreenShare, stopScreenShare, useMediaVersion } from '../media';
import { mediaStatus, reloadMedia, useMediaSourcesVersion } from '../mediaSources';
import { loadCatalog, pluginStatus, reloadPlugin, usePluginsVersion, type PluginInfo } from '../plugins';
import { actions, editingSceneId, findScene, useStore } from '../store';
import { CANVAS_H, CANVAS_W, type Fit, type Layer, type LayerPatch, type MediaLayer, type PluginLayer } from '../types';

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="field"><span>{label}</span>{children}</label>
);

function Num({ value, onChange, min, max, step = 1 }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <input type="number" value={Math.round(value * 100) / 100} min={min} max={max} step={step}
      onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onChange(v); }} />
  );
}

function FitSelect({ value, onChange }: { value: Fit; onChange: (f: Fit) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Fit)}>
      <option value="cover">Fill (crop)</option>
      <option value="contain">Fit (letterbox)</option>
      <option value="stretch">Stretch</option>
    </select>
  );
}

function useDevices(kind: MediaDeviceKind, refreshKey: unknown) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    listDevices(kind).then(setDevices).catch(() => setDevices([]));
  }, [kind, refreshKey]);
  return devices;
}

const FONTS = [
  ['Inter, system-ui, sans-serif', 'Sans'],
  ['Georgia, serif', 'Serif'],
  ['"Impact", "Arial Black", sans-serif', 'Impact'],
  ['"Courier New", monospace', 'Mono'],
  ['"Comic Sans MS", "Comic Neue", cursive', 'Comic'],
];

const VIDEO_SITE = /^https?:\/\/([\w-]+\.)?(twitch\.tv|youtube\.com|youtu\.be|kick\.com)\//i;

/** Turns a Twitch/YouTube player page into its channel/video link for a Media source. */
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
  const [uploading, setUploading] = useState('');
  useEffect(() => setUrl(layer.url), [layer.id, layer.url]);
  const st = mediaStatus(layer.id);
  const label: Record<string, string> = { idle: 'No source yet', resolving: 'Opening the stream…', running: `Playing${st.live ? ' (live)' : ''}`, playing: 'Playing file', ended: 'Video ended', error: st.error || 'Error' };
  return (
    <>
      <Field label="Link (Twitch, YouTube, Kick, .m3u8, .mp4 …)">
        <input value={url} placeholder="https://www.twitch.tv/channel" onChange={(e) => setUrl(e.target.value)}
          onBlur={() => url.trim() !== layer.url && set({ url: url.trim() })}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      </Field>
      <Field label="…or a video file">
        <input type="file" accept="video/mp4,video/webm,video/quicktime"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            setUploading('Uploading…');
            try {
              const res = await fetch('/api/uploads', { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
              const json = await res.json();
              if (!res.ok) throw new Error(json.error);
              set({ file: json.url, url: '', name: file.name.replace(/\.[^.]+$/, '') });
              setUploading('');
            } catch (err) {
              setUploading((err as Error).message);
            }
          }} />
      </Field>
      {uploading && <p className="hint">{uploading}</p>}
      <Field label="Fit"><FitSelect value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
      {!layer.url && <label className="check"><input type="checkbox" checked={layer.loop} onChange={(e) => set({ loop: e.target.checked })} /> Loop file</label>}
      <div className="btn-row"><button onClick={() => reloadMedia(layer.id)} disabled={!layer.url}>Reconnect</button></div>
      <p className={st.state === 'error' ? 'warn' : 'hint'}>{label[st.state]}{st.title && st.state === 'running' ? ` · ${st.title}` : ''}</p>
      <p className="hint">Video is decoded by your browser and drawn directly, so it stays smooth. Sound: see the Audio mixer.</p>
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
    const params = Object.fromEntries(p.params.map((x) => [x.key, x.default]));
    const w = Math.min(CANVAS_W, p.width);
    set({ pluginId: p.id, params, name: p.name, w, h: p.height, x: Math.round((CANVAS_W - w) / 2), transparent: p.transparent });
  }

  return (
    <>
      <Field label="Plugin">
        <select value={layer.pluginId} onChange={(e) => choose(e.target.value)}>
          <option value="">Custom URL…</option>
          {catalog.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      {info && <p className="hint">{info.description}</p>}
      {info?.params.map((prm) => {
        const value = layer.params[prm.key] ?? prm.default;
        const update = (v: string) => set({ params: { ...layer.params, [prm.key]: v } });
        return (
          <Field key={prm.key} label={prm.label}>
            {prm.type === 'select' ? (
              <select value={value} onChange={(e) => update(e.target.value)}>
                {prm.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input type={prm.type} value={value} onChange={(e) => update(e.target.value)} />
            )}
          </Field>
        );
      })}
      {!layer.pluginId && (
        <Field label="URL">
          <input value={url} placeholder="https://… (alerts, widgets, your own page)" onChange={(e) => setUrl(e.target.value)}
            onBlur={() => url !== layer.url && set({ url })}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        </Field>
      )}
      <label className="check"><input type="checkbox" checked={layer.transparent} onChange={(e) => set({ transparent: e.target.checked })} /> Transparent background</label>
      <Field label="Custom CSS">
        <textarea rows={2} value={css} placeholder="body { zoom: 1.2 }" spellCheck={false}
          onChange={(e) => setCss(e.target.value)} onBlur={() => css !== layer.css && set({ css })} />
      </Field>
      <div className="btn-row">
        <button onClick={() => reloadPlugin(layer.id)}>Reload page</button>
      </div>
      {!layer.pluginId && VIDEO_SITE.test(layer.url.replace('player.twitch.tv', 'www.twitch.tv')) && (
        <div className="notice">
          <p className="warn">Video pages are heavy as plugins (rendered off-screen and captured as images), which makes them choppy.</p>
          <button className="primary" onClick={() => {
            // Same position, size, name and audio settings, as a Media source.
            const { id: _id, type: _type, pluginId: _p, params: _pr, transparent: _t, css: _c, ...keep } = layer;
            actions.removeLayer(layer.id);
            const m = actions.addLayer('media');
            actions.updateLayer(m.id, { ...keep, url: mediaLinkFor(layer.url), fit: 'cover', loop: false });
          }}>Convert to Media source (smooth)</button>
        </div>
      )}
      <p className={st.state === 'error' ? 'warn' : 'hint'}>
        {st.state === 'error' ? st.error : st.state === 'ready' ? `Rendering${st.title ? `: ${st.title}` : ''}` : st.state === 'loading' ? 'Loading…' : st.state === 'empty' ? 'No page selected' : 'Connecting…'}
        {st.warning && <span className="warn"> · Page error: {st.warning}</span>}
      </p>
      <p className="hint">The page renders at the layer's size ({Math.round(layer.w)}×{Math.round(layer.h)} px), so resizing reflows it.</p>
    </>
  );
}

function TypeFields({ layer, set }: { layer: Layer; set: (p: LayerPatch) => void }) {
  const mediaVersion = useMediaVersion();
  const cams = useDevices('videoinput', mediaVersion);
  const [uploading, setUploading] = useState('');

  switch (layer.type) {
    case 'plugin':
      return <PluginFields layer={layer} set={set} />;
    case 'media':
      return <MediaFields layer={layer} set={set} />;
    case 'game':
      return (
        <>
          <Field label="Game">
            <select value={layer.game} onChange={(e) => set({ game: e.target.value as 'paint' | 'cards' })}>
              <option value="cards">Fan Cards</option>
              <option value="paint">Paint Clash</option>
            </select>
          </Field>
          <label className="check"><input type="checkbox" checked={!!layer.background} onChange={(e) => set({ background: e.target.checked ? '#0d1022' : '' })} /> Background</label>
          {!!layer.background && <Field label="Background color"><input type="color" value={layer.background.slice(0, 7)} onChange={(e) => set({ background: e.target.value })} /></Field>}
          <p className="hint">{layer.game === 'cards'
            ? 'Run it from the Games panel. Each viewer’s first message prints their trading card; typing “card” prints another (with a cooldown).'
            : 'Run it from the Games panel. Viewers join by sending any emoji in chat; chatting again boosts their ball.'}</p>
        </>
      );
    case 'camera': {
      const err = cameraError(layer.deviceId);
      return (
        <>
          <Field label="Device">
            <select value={layer.deviceId} onChange={(e) => set({ deviceId: e.target.value })}>
              <option value="">System default</option>
              {cams.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </select>
          </Field>
          <Field label="Fit"><FitSelect value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
          <label className="check"><input type="checkbox" checked={layer.mirror} onChange={(e) => set({ mirror: e.target.checked })} /> Mirror</label>
          {err && <p className="warn">{err} <button className="link" onClick={() => retryCamera(layer.deviceId)}>Retry</button></p>}
        </>
      );
    }
    case 'screen': {
      const sharing = isSharing(layer.id);
      return (
        <>
          <div className="btn-row">
            <button className="primary" onClick={() => startScreenShare(layer.id).catch(() => {})}>{sharing ? 'Change shared screen' : 'Share screen'}</button>
            {sharing && <button onClick={() => stopScreenShare(layer.id)}>Stop</button>}
          </div>
          <p className="hint">Screen shares must be picked again after reloading the studio.</p>
          <Field label="Fit"><FitSelect value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
        </>
      );
    }
    case 'image':
      return (
        <>
          <Field label="Image">
            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setUploading('Uploading…');
                try {
                  const res = await fetch('/api/uploads', { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
                  const json = await res.json();
                  if (!res.ok) throw new Error(json.error);
                  set({ src: json.url, name: file.name.replace(/\.[^.]+$/, '') });
                  setUploading('');
                } catch (err) {
                  setUploading((err as Error).message);
                }
              }} />
          </Field>
          {uploading && <p className="hint">{uploading}</p>}
          <Field label="Fit"><FitSelect value={layer.fit} onChange={(fit) => set({ fit })} /></Field>
        </>
      );
    case 'text':
      return (
        <>
          <Field label="Text"><textarea rows={3} value={layer.text} onChange={(e) => set({ text: e.target.value })} /></Field>
          <div className="grid2">
            <Field label="Font">
              <select value={layer.fontFamily} onChange={(e) => set({ fontFamily: e.target.value })}>
                {FONTS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
              </select>
            </Field>
            <Field label="Size"><Num value={layer.fontSize} min={8} max={400} onChange={(fontSize) => set({ fontSize })} /></Field>
            <Field label="Weight">
              <select value={layer.fontWeight} onChange={(e) => set({ fontWeight: +e.target.value })}>
                {[400, 600, 800, 900].map((w) => <option key={w} value={w}>{w}</option>)}
              </select>
            </Field>
            <Field label="Align">
              <select value={layer.align} onChange={(e) => set({ align: e.target.value as 'left' })}>
                <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
              </select>
            </Field>
            <Field label="Color"><input type="color" value={layer.color.slice(0, 7)} onChange={(e) => set({ color: e.target.value })} /></Field>
            <Field label="Padding"><Num value={layer.padding} min={0} max={300} onChange={(padding) => set({ padding })} /></Field>
          </div>
          <label className="check"><input type="checkbox" checked={layer.shadow} onChange={(e) => set({ shadow: e.target.checked })} /> Text shadow</label>
          <label className="check"><input type="checkbox" checked={layer.backgroundOn} onChange={(e) => set({ backgroundOn: e.target.checked })} /> Background</label>
          {layer.backgroundOn && (
            <div className="grid2">
              <Field label="Bg color">
                <input type="color" value={layer.background.slice(0, 7)}
                  onChange={(e) => set({ background: e.target.value + (layer.background.slice(7, 9) || 'ff') })} />
              </Field>
              <Field label="Bg opacity">
                <input type="range" min={0} max={255} value={parseInt(layer.background.slice(7, 9) || 'ff', 16)}
                  onChange={(e) => set({ background: layer.background.slice(0, 7) + (+e.target.value).toString(16).padStart(2, '0') })} />
              </Field>
              <Field label="Corner radius"><Num value={layer.radius} min={0} max={500} onChange={(radius) => set({ radius })} /></Field>
            </div>
          )}
        </>
      );
  }
}

export function Inspector() {
  const layer = useStore((s) => findScene(s.project, editingSceneId(s.project)).layers.find((l) => l.id === s.selectedLayerId));
  if (!layer) {
    return (
      <section className="panel">
        <header className="panel-head"><h2>Properties</h2></header>
        <p className="empty">Select a source on the canvas or in the Sources list. Drag to move, drag handles to resize (Shift keeps proportions, Alt disables snapping).</p>
      </section>
    );
  }
  const set = (p: LayerPatch) => actions.updateLayer(layer.id, p);
  return (
    <section className="panel">
      <header className="panel-head"><h2>Properties</h2><span className="tag">{layer.type}</span></header>
      <div className="form">
        <Field label="Name"><input value={layer.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <TypeFields layer={layer} set={set} />
        <div className="grid4">
          <Field label="X"><Num value={layer.x} onChange={(x) => set({ x })} /></Field>
          <Field label="Y"><Num value={layer.y} onChange={(y) => set({ y })} /></Field>
          <Field label="W"><Num value={layer.w} min={1} onChange={(w) => set({ w })} /></Field>
          <Field label="H"><Num value={layer.h} min={1} onChange={(h) => set({ h })} /></Field>
        </div>
        <div className="btn-row">
          <button onClick={() => set({ x: 0, y: 0, w: CANVAS_W, h: CANVAS_H })}>Fill canvas</button>
          <button onClick={() => set({ x: Math.round((CANVAS_W - layer.w) / 2) })}>Center H</button>
          <button onClick={() => set({ y: Math.round((CANVAS_H - layer.h) / 2) })}>Center V</button>
        </div>
        <Field label={`Opacity ${Math.round(layer.opacity * 100)}%`}>
          <input type="range" min={0} max={1} step={0.01} value={layer.opacity} onChange={(e) => set({ opacity: +e.target.value })} />
        </Field>
      </div>
    </section>
  );
}
