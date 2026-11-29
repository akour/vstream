import { useEffect, useRef, useState } from 'react';
import { attachView } from '../engine';
import { useStats, useYoutube } from '../games';
import { BUSY_STATES, useOutputStatus } from '../output';
import { actions, editingSceneId, findScene, getState, previewDiffers, useStore } from '../store';
import { CANVAS_H, CANVAS_W, type Layer } from '../types';
import { FitStage, Icon, Spark, Switch, fmtNum, local, setLocal } from './kit';
import { addSource, QUICK_ADD, TYPE_ICON, TYPE_LABEL } from './Layers';
import { TransitionPicker } from './Scenes';

/** A canvas the render loop draws: the program, or the scene being edited (Preview in studio mode). */
function StageCanvas({ kind }: { kind: 'program' | 'target' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => attachView(ref.current!, kind), [kind]);
  return <canvas ref={ref} className="stage-canvas" />;
}
/** Height of a monitor's label plus its gap (keep in step with .mon-label and .mon in styles.css). */
const LABEL_H = 34;
const stageBox = (sw: number) => ({ width: sw, height: Math.round((sw * CANVAS_H) / CANVAS_W), borderRadius: Math.min(sw, (sw * CANVAS_H) / CANVAS_W) * 0.045 });

/** Where YouTube's own buttons, title and chat sit over a vertical live. */
const SAFE = [
  { x: 0, y: 0, w: 1080, h: 150, label: 'Live badge & viewers' },
  { x: 900, y: 820, w: 180, h: 740, label: 'Buttons' },
  { x: 0, y: 1580, w: 1080, h: 340, label: 'Title, chat & subscribe' },
];
export const useSafeZones = () => {
  const [on, setOn] = useState(() => local('vss.safe', true));
  return [on, (v: boolean) => { setOn(v); setLocal('vss.safe', v); }] as const;
};

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const SNAP = 16;
interface Drag { id: string; mode: 'move' | Handle; x0: number; y0: number; orig: Pick<Layer, 'x' | 'y' | 'w' | 'h'> }

export function EditStage({ sw, safe }: { sw: number; safe: boolean }) {
  const scene = useStore((s) => findScene(s.project, editingSceneId(s.project)));
  const onAir = useStore((s) => s.project.liveSceneId === editingSceneId(s.project));
  const studio = useStore((s) => s.project.studioMode);
  const selectedId = useStore((s) => s.selectedLayerId);
  const overlay = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const scale = sw / CANVAS_W;
  const selected = scene.layers.find((l) => l.id === selectedId);

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = overlay.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * CANVAS_W, y: ((e.clientY - r.top) / r.height) * CANVAS_H };
  };
  function begin(e: React.PointerEvent, id: string, mode: Drag['mode']) {
    const layer = findScene(getState().project, editingSceneId(getState().project)).layers.find((l) => l.id === id);
    if (!layer || layer.locked) return;
    e.stopPropagation();
    overlay.current!.setPointerCapture(e.pointerId);
    const p = toCanvas(e);
    drag.current = { id, mode, x0: p.x, y0: p.y, orig: { x: layer.x, y: layer.y, w: layer.w, h: layer.h } };
  }
  function down(e: React.PointerEvent) {
    const p = toCanvas(e);
    const hit = [...scene.layers].reverse().find((l) => l.visible && p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h);
    actions.selectLayer(hit?.id ?? null);
    if (hit) begin(e, hit.id, 'move');
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = toCanvas(e);
    const dx = p.x - d.x0, dy = p.y - d.y0;
    let { x, y, w, h } = d.orig;
    let gx: number | null = null, gy: number | null = null;
    if (d.mode === 'move') {
      x += dx; y += dy;
      if (!e.altKey) {
        for (const off of [0, w / 2, w]) { const g = [0, CANVAS_W / 2, CANVAS_W].find((v) => Math.abs(x + off - v) < SNAP); if (g !== undefined) { x = g - off; gx = g; break; } }
        for (const off of [0, h / 2, h]) { const g = [0, CANVAS_H / 2, CANVAS_H].find((v) => Math.abs(y + off - v) < SNAP); if (g !== undefined) { y = g - off; gy = g; break; } }
      }
    } else {
      const m = d.mode;
      if (m.includes('e')) w = d.orig.w + dx;
      if (m.includes('s')) h = d.orig.h + dy;
      if (m.includes('w')) { w = d.orig.w - dx; x = d.orig.x + dx; }
      if (m.includes('n')) { h = d.orig.h - dy; y = d.orig.y + dy; }
      if (e.shiftKey && m.length === 2) {
        const ratio = d.orig.w / d.orig.h;
        if (Math.abs(dx) > Math.abs(dy)) { const nh = w / ratio; if (m.includes('n')) y = d.orig.y + d.orig.h - nh; h = nh; }
        else { const nw = h * ratio; if (m.includes('w')) x = d.orig.x + d.orig.w - nw; w = nw; }
      }
      if (w < 20) { if (m.includes('w')) x -= 20 - w; w = 20; }
      if (h < 20) { if (m.includes('n')) y -= 20 - h; h = 20; }
    }
    setGuides({ x: gx, y: gy });
    actions.updateLayer(d.id, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }
  function up(e: React.PointerEvent) {
    if (overlay.current?.hasPointerCapture(e.pointerId)) overlay.current.releasePointerCapture(e.pointerId);
    drag.current = null;
    setGuides({ x: null, y: null });
  }

  return (
    <div className={`stage${onAir ? ' tally' : studio ? ' next' : ''}`} style={stageBox(sw)}>
      <StageCanvas kind="target" />
      {safe && CANVAS_H > CANVAS_W && SAFE.map((z) => <div key={z.label} className="safe" style={{ left: z.x * scale, top: z.y * scale, width: z.w * scale, height: z.h * scale }}><span>{z.label}</span></div>)}
      <div ref={overlay} className="ov" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {guides.x !== null && <div className="guide v" style={{ left: guides.x * scale }} />}
        {guides.y !== null && <div className="guide hz" style={{ top: guides.y * scale }} />}
        {selected && selected.visible && (
          <div className={`sel${selected.locked ? ' locked' : ''}${selected.h * scale < 56 ? ' thin-y' : ''}${selected.w * scale < 56 ? ' thin-x' : ''}`} style={{ left: selected.x * scale, top: selected.y * scale, width: selected.w * scale, height: selected.h * scale }}>
            <span className="sel-tag" style={selected.y * scale > 24 ? { top: -21, left: -1 } : undefined}>{selected.name} · {Math.round(selected.w)}×{Math.round(selected.h)}</span>
            {!selected.locked && HANDLES.map((hd) => <span key={hd} className={`h h-${hd}`} onPointerDown={(e) => begin(e, selected.id, hd)} />)}
          </div>
        )}
      </div>
      {scene.layers.length === 0 && (
        <div className="empty-scene">
          <h3>This scene is empty</h3>
          <p>Start with a video link, some text, your camera or a game.</p>
          <div className="quick">{QUICK_ADD.map((k) => <button key={k} type="button" onClick={() => addSource(k)}><Icon n={TYPE_ICON[k]} s={15} />{TYPE_LABEL[k]}</button>)}</div>
        </div>
      )}
    </div>
  );
}

export function ProgramStage({ sw }: { sw: number }) {
  return <div className="stage tally" style={stageBox(sw)}><StageCanvas kind="program" /></div>;
}

/** Problems with the running stream, where they can't be missed. */
export function StreamAlerts() {
  const st = useOutputStatus();
  const yt = useYoutube();
  const items: { tone: 'warn' | 'bad'; text: string }[] = [];
  if (st.rejoining) items.push({ tone: 'warn', text: 'Reconnecting this window to the running stream…' });
  if (st.state === 'reconnecting') items.push({ tone: 'warn', text: `The connection to ${st.destination === 'youtube' ? 'YouTube' : st.destination === 'tiktok' ? 'TikTok' : st.destination === 'facebook' ? 'Facebook' : 'the destination'} dropped. Reconnecting by itself${st.restarts ? ` (attempt ${st.restarts})` : ''}; the broadcast stays up.` });
  if (st.holding && !st.rejoining && st.state === 'live') items.push({ tone: 'bad', text: "Viewers see a frozen picture: the studio's video isn't reaching the output." });
  if (st.stats && st.stats.speed < 0.95 && BUSY_STATES.includes(st.state)) items.push({ tone: 'warn', text: 'The encoder is falling behind (speed under 1×). Try a hardware encoder or a lower bitrate in Settings.' });
  if (st.error && st.state !== 'idle') items.push({ tone: 'bad', text: st.error });
  if (st.notice) items.push({ tone: 'warn', text: st.notice });
  if (yt?.broadcast.phase === 'error' && yt.broadcast.error) items.push({ tone: 'bad', text: `YouTube: ${yt.broadcast.error}` });
  if (!items.length) return null;
  return <div className="alerts">{items.map((a, i) => <div key={i} className={`alert ${a.tone}`}><Icon n="warn" s={16} />{a.text}</div>)}</div>;
}

const HEALTH: Record<string, [string, 'ok' | 'warn' | 'bad' | undefined]> = { good: ['Excellent', 'ok'], ok: ['Good', 'ok'], bad: ['Poor', 'bad'], noData: ['No data', undefined], revoked: ['Revoked', 'bad'] };

export function StatsStrip({ compact }: { compact?: boolean }) {
  const stats = useStats();
  const st = useOutputStatus();
  const live = !!stats?.live;
  const s = stats?.summary;
  const test = st.destination === 'file';
  const health = s?.health ? HEALTH[s.health.status] ?? [s.health.status, undefined] : null;
  const items: { k: string; v: string; sub: string; tone?: string; spark?: number[] }[] = [
    { k: 'Watching now', v: live && !test ? fmtNum(s?.viewers) : '—', sub: live ? (test ? 'Test recording' : `Peak ${fmtNum(s?.peak)}`) : 'Starts when you go live', spark: (stats?.samples ?? []).slice(-40).map((x) => x.v ?? 0) },
    { k: 'Chat per min', v: live ? (s?.chatPerMin ?? 0).toFixed(1) : '—', sub: live ? `${fmtNum(s?.messages)} messages · ${fmtNum(s?.chatters)} people` : 'Chat counts while live' },
    { k: 'Likes', v: live && !test ? fmtNum(s?.likes) : '—', sub: live && s?.subsGained != null ? `${s.subsGained >= 0 ? '+' : ''}${s.subsGained} subscribers` : 'YouTube likes' },
    { k: 'Stream health', v: live ? (health ? health[0] : compact && s?.fps != null ? `${s.fps} fps` : st.state === 'live' ? 'Sending' : '—') : 'Ready', tone: live ? health?.[1] : 'ok', sub: s?.fps != null ? `${s.fps} fps · ${s.kbps != null ? (s.kbps / 1000).toFixed(1) : '—'} Mbps` : 'Output fps and bitrate' },
  ];
  // A test recording has no viewers or likes: in the slim live row, leave those cells out.
  const shown = compact && test ? items.filter((it) => it.k !== 'Watching now' && it.k !== 'Likes') : items;
  return (
    <div className={`strip${compact ? ' compact' : ''}`} style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
      {shown.map((it) => (
        <div key={it.k} title={`${it.k}: ${it.v} · ${it.sub}`}>
          <span className="label">{it.k}</span>
          <div className="strip-row"><strong className={it.tone ?? ''}>{it.v}</strong>{it.spark && !compact && live && <Spark values={it.spark} />}</div>
          <span className="strip-sub">{it.sub}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * The studio, like OBS. Studio mode off: one stage with the live scene, edits go
 * straight to the stream. Studio mode on: Preview (editable) | Transition | Program.
 */
export function StudioCenter() {
  const studio = useStore((s) => s.project.studioMode);
  const live = useStore((s) => findScene(s.project, s.project.liveSceneId));
  const preview = useStore((s) => findScene(s.project, s.project.previewSceneId));
  const transitioning = useStore((s) => !!s.transition);
  const pending = useStore((s) => previewDiffers(s.project));
  const streaming = BUSY_STATES.includes(useOutputStatus().state);
  const [safe, setSafe] = useSafeZones();
  return (
    <div className="stage-area">
      <StreamAlerts />
      <div className="stage-bar">
        <label className="studio-toggle" title="Edit a scene in Preview, then put it on air with Transition">
          <Switch on={studio} onChange={actions.setStudioMode} label="Studio mode" /><strong>Studio mode</strong>
        </label>
        {streaming && <StatsStrip compact />}
        <div className="stage-tools">
          {CANVAS_H > CANVAS_W && <button className="chip toggle" aria-pressed={safe} onClick={() => setSafe(!safe)} title="Shows where the app's own badge, buttons, title and chat cover a vertical live (YouTube's layout; TikTok and Facebook are close)"><Icon n="safe" s={14} />Safe zones</button>}
        </div>
      </div>
      {studio ? (
        <div className="studio-row">
          <FitStage reserve={LABEL_H}>{(sw) => (
            <div className="mon">
              <div className="mon-label"><span className="chip next xs">Preview</span><strong>{preview.name}</strong></div>
              <EditStage sw={sw} safe={safe} />
            </div>
          )}</FitStage>
          <div className="trans-col">
            <button className="btn primary trans-btn" onClick={actions.transitionPreview} disabled={transitioning || !pending} title={pending ? 'Put the Preview scene on air (Space)' : 'Nothing new in Preview'}>Transition <Icon n="chevron" s={16} /></button>
            <TransitionPicker vertical />
            <kbd>Space</kbd>
          </div>
          <FitStage reserve={LABEL_H}>{(sw) => (
            <div className="mon">
              <div className="mon-label"><span className="chip tally xs"><span className="dot" />Program</span><strong>{live.name}</strong></div>
              <ProgramStage sw={sw} />
            </div>
          )}</FitStage>
        </div>
      ) : (
        <div className="studio-row single">
          <FitStage reserve={LABEL_H}>{(sw) => (
            <div className="mon">
              <div className="mon-label"><span className="chip tally xs"><span className="dot" />Live</span><strong>{live.name}</strong><span className="muted small">edits go straight to the stream</span></div>
              <EditStage sw={sw} safe={safe} />
            </div>
          )}</FitStage>
        </div>
      )}
    </div>
  );
}
