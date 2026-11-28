import { useEffect, useRef } from 'react';
import { useCards, useStats, useTrivia } from './games';
import { isControl } from './mode';
import { BUSY_STATES, rejoinIfLive, useOutputStatus } from './output';
import { actions, editingSceneId, findScene, getState, useStore } from './store';
import { AudioStrip } from './ui/Audio';
import { Insights, RecapScreen, openRecap, useRecap, type Recap } from './ui/Insights';
import { Toasts, closeSheet, openSheet, toast, typing, useMedia, useSheet } from './ui/kit';
import { LayersPanel, PropsPanel } from './ui/Layers';
import { LivePanel } from './ui/Live';
import { MobileStudio } from './ui/Mobile';
import { ScenesRail } from './ui/Scenes';
import { Sheets } from './ui/Sheets';
import { StudioCenter } from './ui/Stage';
import { TopBar } from './ui/TopBar';
import { loadSettings, micDeviceId } from './ui/settings';
import { nativeApp, runBack } from './nativeApp';
import { isSharingCamera, useRemoteCams } from './remoteCam';

function useKeyboard() {
  const sheet = useSheet();
  const sheetRef = useRef(sheet);
  sheetRef.current = sheet;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = getState();
      if (e.key === 'Escape') { if (sheetRef.current) closeSheet(); else actions.selectLayer(null); return; }
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || sheetRef.current) return;
      if (e.key === '?') return openSheet('shortcuts');
      const k = e.key.toLowerCase();
      if (k === 's') return actions.setMode('studio');
      if (k === 'i') return actions.setMode('insights');
      if (s.mode !== 'studio') return;
      if (/^[1-9]$/.test(e.key)) {
        const sc = s.project.scenes[+e.key - 1];
        if (sc) actions.selectScene(sc.id);
        return;
      }
      if (e.code === 'Space' && s.project.studioMode) { e.preventDefault(); actions.transitionPreview(); return; }
      if (!s.selectedLayerId) return;
      const l = findScene(s.project, editingSceneId(s.project)).layers.find((x) => x.id === s.selectedLayerId);
      if (!l) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); actions.removeLayer(l.id); return; }
      if (e.key.startsWith('Arrow') && !l.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        actions.updateLayer(l.id, { x: l.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0), y: l.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** Rejoins a running stream, warns before closing a window that streams, and opens the recap when a stream ends. */
function useStreamLifecycle() {
  const out = useOutputStatus();
  const stats = useStats();
  const trivia = useTrivia();
  const cards = useCards();
  const snap = useRef<Recap | null>(null);
  const prev = useRef(out.state);
  const busy = BUSY_STATES.includes(out.state);

  useEffect(() => { void loadSettings().then((s) => rejoinIfLive({ micDeviceId: micDeviceId(), quality: s?.quality ?? 1280 })); }, []);
  // In the Android app: keep the phone's screen on while a stream runs.
  useRemoteCams();
  const filming = isSharingCamera();
  useEffect(() => { nativeApp()?.keepAwake(busy || filming); }, [busy, filming]); // live, or this phone is the camera
  useEffect(() => {
    if (!busy || isControl()) return; // with the engine, closing this window is harmless
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  // Keep the latest numbers of a running stream, for its recap.
  if (stats?.live && stats.summary) snap.current = { summary: stats.summary, samples: stats.samples, leaders: trivia?.fullLeaderboard ?? [], best: cards?.best ?? [], fresh: true };
  useEffect(() => {
    const was = prev.current;
    prev.current = out.state;
    if (out.state === 'failed' && was !== 'failed' && out.error) toast(out.error, 'bad');
    if ((was === 'live' || was === 'reconnecting' || was === 'stopping') && (out.state === 'stopped' || out.state === 'idle')) {
      const r = snap.current;
      snap.current = null;
      // Stats update every 15 s: count the length up to the real end.
      const seconds = r ? Math.max(r.summary.seconds, Math.round((Date.now() - r.summary.startedAt) / 1000)) : 0;
      if (r && seconds >= 30) openRecap({ ...r, summary: { ...r.summary, seconds, endedAt: Date.now() } });
    }
  }, [out.state, out.error]);
}

function DesktopStudio() {
  const mode = useStore((s) => s.mode);
  return (
    <div className="app">
      <TopBar />
      {mode === 'insights' ? (
        <main className="screen"><Insights /></main>
      ) : (
        <div className="studio">
          <ScenesRail />
          <main className="center"><StudioCenter /><AudioStrip /></main>
          <aside className="ctx" aria-label="Sources, chat and games">
            <LivePanel sources={<div className="ctx-inner"><LayersPanel /><PropsPanel /></div>} />
          </aside>
        </div>
      )}
    </div>
  );
}

export function App() {
  const loaded = useStore((s) => s.loaded);
  const mobile = useMedia('(max-width: 819px)');
  const recap = useRecap();
  const sheet = useSheet();
  useKeyboard();
  useStreamLifecycle();
  // Android Back (in the app): close a sheet, leave the recap, then whatever the layout handles (back to Scenes).
  window.vstreamBack = () => {
    if (sheet) { closeSheet(); return true; }
    if (recap) { openRecap(null); return true; }
    return runBack();
  };
  if (!loaded) return <div className="loading"><span className="spin" />Loading the studio…</div>;
  return (
    <>
      {recap ? <RecapScreen r={recap} onBack={() => openRecap(null)} /> : mobile ? <MobileStudio /> : <DesktopStudio />}
      <Sheets />
      <Toasts />
    </>
  );
}
