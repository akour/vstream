import { useEffect, useState } from 'react';

declare const __VSS_VERSION__: string;

interface Info { version: string; name: string; date: string; commit: string }
interface VersionStatus { running: Info & { startedAt: number }; onDisk: Info; updateWaiting: boolean; engine?: (Info & { startedAt: number }) | null; engineUpdateWaiting?: boolean }

/**
 * "v0.5.0 · Version in the top bar": the running version and the name of the
 * latest change (see CHANGELOG.md). Also says when this window is older than
 * the backend (press Ctrl+R), a newer version is built and waiting for the
 * app to restart, or the engine (which makes the stream) still runs an older
 * version: it switches over by itself once no stream is running.
 */
export function VersionBadge() {
  const [st, setSt] = useState<VersionStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch('/api/version').then((r) => (r.ok ? r.json() : null)).then((v) => alive && setSt(v)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const ui = __VSS_VERSION__;
  if (!st) return <div className="version" title="This window's version">v{ui}</div>;
  const r = st.running;
  const reload = r.version !== ui;
  const tip = [
    `Running v${r.version}${r.name ? ` — ${r.name}` : ''}`,
    r.date && `Released ${r.date}`,
    r.commit && `Commit ${r.commit}`,
    `App started ${new Date(r.startedAt).toLocaleString()}`,
    st.engine && `Engine v${st.engine.version}${st.engine.commit ? ` (${st.engine.commit})` : ''}, started ${new Date(st.engine.startedAt).toLocaleString()}`,
    st.engineUpdateWaiting && `The engine updates to v${st.onDisk.version} by itself when no stream is running. Your stream is never interrupted for an update.`,
    reload && `This window is v${ui}: press Ctrl+R to load v${r.version}.`,
    st.updateWaiting && `v${st.onDisk.version}${st.onDisk.name ? ` — ${st.onDisk.name}` : ''} (${st.onDisk.commit}) is built and loads when the app restarts (after the stream).`,
  ].filter(Boolean).join('\n');
  return (
    <div className="version" title={tip}>
      <b>v{r.version}</b>{r.name && <span className="version-name"> · {r.name}</span>}
      {reload && <span className="version-flag">Ctrl+R</span>}
      {!reload && st.updateWaiting && <span className="version-flag soft">v{st.onDisk.version} ready</span>}
      {!reload && !st.updateWaiting && st.engineUpdateWaiting && <span className="version-flag soft">engine updates after the stream</span>}
    </div>
  );
}
