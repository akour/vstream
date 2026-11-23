import { useEffect, useRef } from 'react';
import { MIC_CHANNEL, audioSettings, audioState, channelLevel, hasChannel, startAudio, useAudioVersion } from '../audio';
import { actions, findScene, useStore } from '../store';
import type { AudioLayer, MonitorMode } from '../types';

/** Live peak meter, drawn outside React for smoothness. */
function Meter({ id }: { id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    let shown = 0;
    const loop = () => {
      const peak = channelLevel(id);
      shown = Math.max(peak, shown * 0.85); // fast attack, smooth release
      const db = shown > 0 ? 20 * Math.log10(shown) : -60;
      const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
      if (ref.current) {
        ref.current.style.width = `${pct}%`;
        ref.current.dataset.level = db > -3 ? 'hot' : db > -12 ? 'warm' : 'ok';
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [id]);
  return <div className="meter"><div ref={ref} className="meter-fill" /></div>;
}

function Row(props: {
  id: string;
  name: string;
  tag?: string;
  volume: number;
  muted: boolean;
  onVolume: (v: number) => void;
  onMute: () => void;
  monitor?: MonitorMode;
  onMonitor?: (m: MonitorMode) => void;
  idle?: string;
}) {
  return (
    <div className={`mix-row${props.muted ? ' muted' : ''}`}>
      <div className="mix-head">
        <span className="row-name">{props.name}</span>
        {props.tag && <span className="mix-tag">{props.tag}</span>}
        <button className={`mute${props.muted ? ' on' : ''}`} title={props.muted ? 'Unmute' : 'Mute'} onClick={props.onMute}>
          {props.muted ? '🔇' : '🔊'}
        </button>
      </div>
      <Meter id={props.id} />
      <div className="mix-controls">
        <input type="range" min={0} max={1.5} step={0.01} value={props.volume} title={`${Math.round(props.volume * 100)}%`}
          onChange={(e) => props.onVolume(+e.target.value)} onDoubleClick={() => props.onVolume(1)} />
        <span className="mix-vol">{Math.round(props.volume * 100)}%</span>
        {props.onMonitor && (
          <select value={props.monitor} onChange={(e) => props.onMonitor!(e.target.value as MonitorMode)} title="Audio monitoring">
            <option value="off">Monitor off</option>
            <option value="only">Monitor only (mute output)</option>
            <option value="both">Monitor and output</option>
          </select>
        )}
      </div>
      {props.idle && <p className="hint">{props.idle}</p>}
    </div>
  );
}

export function AudioMixer() {
  useAudioVersion();
  const project = useStore((s) => s.project);
  const state = audioState();

  // Audio sources in the program scene, plus the preview scene in studio mode.
  const sceneIds = [project.liveSceneId, ...(project.studioMode && project.previewSceneId !== project.liveSceneId ? [project.previewSceneId] : [])];
  const rows: { layer: AudioLayer; tag?: string }[] = [];
  for (const id of sceneIds) {
    const sc = findScene(project, id);
    for (const l of sc.layers) if (l.type === 'plugin' || l.type === 'media') rows.push({ layer: l, tag: id === project.liveSceneId ? undefined : `preview · ${sc.name}` });
  }
  const mic = project.mic ?? { volume: 1, muted: false };

  return (
    <section className="panel">
      <header className="panel-head"><h2>Audio mixer</h2></header>
      {state !== 'running' && (
        <div className="btn-row" style={{ marginBottom: 8 }}>
          <button className="primary" onClick={() => startAudio()}>Enable audio</button>
          <span className="hint">Browsers start audio only after a click.</span>
        </div>
      )}
      <Row id={MIC_CHANNEL} name="Microphone" volume={mic.volume} muted={mic.muted}
        onVolume={(volume) => actions.setMic({ volume })} onMute={() => actions.setMic({ muted: !mic.muted })}
        idle={hasChannel(MIC_CHANNEL) ? undefined : 'Captured while streaming or recording.'} />
      {rows.map(({ layer, tag }) => {
        const a = audioSettings(layer);
        return (
          <Row key={layer.id} id={layer.id} name={layer.name} tag={tag} volume={a.volume} muted={a.muted} monitor={a.monitor}
            onVolume={(volume) => actions.updateLayer(layer.id, { volume })}
            onMute={() => actions.updateLayer(layer.id, { muted: !a.muted })}
            onMonitor={(monitor) => actions.updateLayer(layer.id, { monitor })}
            idle={!layer.visible ? 'Hidden — not playing on air.' : undefined} />
        );
      })}
      {!rows.length && <p className="empty">Plugin layers with sound (players, alerts, games) appear here.</p>}
    </section>
  );
}
