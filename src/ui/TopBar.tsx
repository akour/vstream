import { VersionBadge } from '../components/VersionBadge';
import { useEngineInfo } from '../control';
import { useStats, useYoutube } from '../games';
import { isControl } from '../mode';
import { BUSY_STATES, useOutputStatus } from '../output';
import { actions, useStore, type Mode } from '../store';
import { Icon, fmtNum, openSheet, setLocal, timecode, useNow, type IconName } from './kit';

export function Brand() {
  return <span className="brand"><span className="mark" /><span className="brand-word">vstream</span></span>;
}

export const MODES: [Mode, string, IconName, string][] = [['studio', 'Studio', 'scenes', 'S'], ['insights', 'Insights', 'stats', 'I']];

export function EngineChip() {
  const info = useEngineInfo();
  const open = () => { setLocal('vss.setTab', 'stream'); openSheet('settings'); };
  if (!isControl()) return <button className="chip engine" onClick={open} title="Where your stream is made"><span className="dot ok" />This window</button>;
  const up = info.state === 'running';
  const label = { running: 'Engine', starting: 'Engine starting', down: 'Engine down', unknown: 'Connecting' }[info.state];
  return (
    <button className="chip engine" onClick={open} title={info.error || 'The vStream engine draws and sends your stream'}>
      <span className={`dot ${up ? 'ok' : info.state === 'down' ? 'bad' : 'warm pulse'}`} />{label}
    </button>
  );
}

/** Go live, or the live/recording chip with time and viewers, and End. */
export function LiveControl() {
  const st = useOutputStatus();
  const stats = useStats();
  const now = useNow(1000);
  const busy = BUSY_STATES.includes(st.state);
  if (!busy) {
    return <button className="btn primary golive" onClick={() => openSheet('golive')}><span className="rec-dot" />Go live</button>;
  }
  if (st.state === 'connecting' || st.state === 'starting') {
    return <div className="livectl"><span className="chip livechip cue"><span className="spin" />{st.state === 'connecting' ? 'Connecting…' : 'Starting…'}</span><button className="btn sm" onClick={() => openSheet('end')}>Stop</button></div>;
  }
  if (st.state === 'stopping') return <span className="chip livechip"><span className="spin" />Ending…</span>;
  const test = st.destination === 'file';
  const secs = st.startedAt ? Math.max(0, (now - st.startedAt) / 1000) : 0;
  const viewers = stats?.live ? stats.summary?.viewers : null;
  const tone = st.state === 'reconnecting' ? 'warn' : test ? 'cue' : 'tally';
  return (
    <div className="livectl">
      <span className={`chip livechip ${tone}`} title={st.state === 'reconnecting' ? 'Reconnecting to the destination' : undefined}>
        <span className="dot pulse" />{st.state === 'reconnecting' ? 'RECONNECTING' : test ? 'REC' : 'LIVE'}
        <span className="mono">{timecode(secs)}</span>
        {!test && viewers != null && <><span className="sep" /><Icon n="eye" s={14} /><span className="mono">{fmtNum(viewers)}</span></>}
      </span>
      <button className="btn sm" onClick={() => openSheet('end')}>End</button>
    </div>
  );
}

export function TopBar() {
  const mode = useStore((s) => s.mode);
  const yt = useYoutube();
  return (
    <header className="top">
      <div className="top-l">
        <Brand />
        <VersionBadge />
        {yt?.channelTitle && <span className="top-ch">{yt.channelTitle}</span>}
      </div>
      <nav className="modes" aria-label="Studio mode">
        {MODES.map(([id, label, icon, k]) => (
          <button key={id} aria-pressed={mode === id} onClick={() => actions.setMode(id)} title={`${label} (${k})`}><Icon n={icon} s={16} />{label}</button>
        ))}
      </nav>
      <div className="top-r">
        <EngineChip />
        <LiveControl />
        <button className="icon-btn lg" onClick={() => openSheet('settings')} aria-label="Settings" title="Settings"><Icon n="gear" s={19} /></button>
      </div>
    </header>
  );
}
