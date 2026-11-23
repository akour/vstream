import { useEffect, useState } from 'react';
import { VersionBadge } from './components/VersionBadge';
import { AudioMixer } from './components/AudioMixer';
import { GamesPanel } from './components/GamesPanel';
import { Inspector } from './components/Inspector';
import { ScenesPanel, SourcesPanel } from './components/Panels';
import { ProgramMonitor, StageEditor } from './components/StageEditor';
import { StatsPanel } from './components/StatsPanel';
import { StreamPanel } from './components/StreamPanel';
import { useOutputStatus } from './output';
import { actions, findScene, getState, useStore } from './store';
import type { TransitionKind } from './types';

function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return;
      const { selectedLayerId: id, project } = getState();
      if (e.key === ' ' && project.studioMode) {
        e.preventDefault();
        actions.goLive();
        return;
      }
      if (!id) return;
      const scene = findScene(project, project.studioMode ? project.previewSceneId : project.liveSceneId);
      const l = scene.layers.find((x) => x.id === id);
      if (!l) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        actions.removeLayer(id);
      } else if (e.key === 'Escape') {
        actions.selectLayer(null);
      } else if (e.key.startsWith('Arrow') && !l.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        actions.updateLayer(id, { x: l.x + dx, y: l.y + dy });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function TopBar({ stats, onStats }: { stats: boolean; onStats: () => void }) {
  const project = useStore((s) => s.project);
  const out = useOutputStatus();
  const onAir = out.state === 'live' && out.destination !== 'file';
  const recording = out.state === 'live' && out.destination === 'file';
  return (
    <header className="topbar">
      <div className="brand"><span className="logo">▮</span> vStream</div>
      <VersionBadge />
      <div className="top-controls">
        <label className="check">
          <input type="checkbox" checked={project.studioMode} onChange={(e) => actions.setStudioMode(e.target.checked)} /> Studio mode
        </label>
        <label className="field inline"><span>Transition</span>
          <select value={project.transition.kind} onChange={(e) => actions.setTransition(e.target.value as TransitionKind)}>
            <option value="cut">Cut</option><option value="fade">Fade</option><option value="slide">Slide</option>
          </select>
        </label>
        {project.transition.kind !== 'cut' && (
          <label className="field inline"><span>ms</span>
            <input type="number" min={100} max={3000} step={50} value={project.transition.durationMs} style={{ width: 70 }}
              onChange={(e) => actions.setTransition(project.transition.kind, Math.max(0, +e.target.value || 0))} />
          </label>
        )}
      </div>
      <button className={`stats-toggle${stats ? ' on' : ''}`} onClick={onStats} title="Show or hide stream stats">📈 Stats</button>
      <div className={`onair${onAir ? ' on' : recording ? ' rec' : ''}`}>{onAir ? '● ON AIR' : recording ? '● REC (test)' : 'OFFLINE'}</div>
    </header>
  );
}

export function App() {
  const studio = useStore((s) => s.project.studioMode);
  const loaded = useStore((s) => s.loaded);
  const liveName = useStore((s) => findScene(s.project, s.project.liveSceneId).name);
  const previewName = useStore((s) => findScene(s.project, s.project.previewSceneId).name);
  const transitioning = useStore((s) => !!s.transition);
  useKeyboard();
  const [stats, setStats] = useState(() => { try { return localStorage.getItem('vss.stats') !== '0'; } catch { return true; } });
  const toggleStats = () => setStats((v) => { try { localStorage.setItem('vss.stats', v ? '0' : '1'); } catch { /* private mode */ } return !v; });

  if (!loaded) return <div className="loading">Loading studio…</div>;

  return (
    <div className={`app${stats ? ' with-stats' : ''}`}>
      <TopBar stats={stats} onStats={toggleStats} />
      <aside className="col left">
        <ScenesPanel />
        <SourcesPanel />
        <GamesPanel />
      </aside>
      <main className={`stages${studio ? ' studio' : ''}`}>
        <div className="stage-col">
          <div className="stage-label">{studio ? <>Preview · <b>{previewName}</b></> : <>Live · <b>{liveName}</b> <span className="hint">(edits go straight to the stream)</span></>}</div>
          <StageEditor />
        </div>
        {studio && (
          <div className="go-live">
            <button className="go" onClick={actions.goLive} disabled={transitioning} title="Space">Transition ⇢</button>
          </div>
        )}
        <div className="stage-col" style={studio ? undefined : { display: 'none' }}>
          <div className="stage-label live-label">Program · <b>{liveName}</b></div>
          <ProgramMonitor />
        </div>
      </main>
      {stats && <StatsPanel />}
      <aside className="col right">
        <Inspector />
        <AudioMixer />
        <StreamPanel />
      </aside>
    </div>
  );
}
