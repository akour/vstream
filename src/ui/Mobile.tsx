import { useEffect } from 'react';
import { useChatLog } from '../games';
import { actions, useStore, type Mode } from '../store';
import { AudioStrip } from './Audio';
import { Insights } from './Insights';
import { FitStage, Icon, Seg, Thumb, openSheet, useLocal, type IconName } from './kit';
import { LayersPanel, PropsPanel } from './Layers';
import { LivePanel } from './Live';
import { TransitionPicker } from './Scenes';
import { EditStage, ProgramStage, StatsStrip, StreamAlerts, useSafeZones } from './Stage';
import { EngineChip, LiveControl } from './TopBar';

type Tab = 'scenes' | 'edit' | 'games' | 'chat' | 'stats';
const TABS: [Tab, string, IconName, Mode][] = [['scenes', 'Scenes', 'scenes', 'control'], ['edit', 'Edit', 'edit', 'edit'], ['games', 'Games', 'games', 'control'], ['chat', 'Chat', 'chat', 'control'], ['stats', 'Stats', 'stats', 'insights']];

/** Phones: the stream on top, one job per tab below. Works as a remote for the engine. */
export function MobileStudio() {
  const [tab, setTabRaw] = useLocal<Tab>('vss.mtab', 'scenes');
  const [game, setGame] = useLocal<'trivia' | 'cards'>('vss.mgame', 'trivia');
  const mode = useStore((s) => s.mode);
  const scenes = useStore((s) => s.project.scenes);
  const liveId = useStore((s) => s.project.liveSceneId);
  const nextId = useStore((s) => s.project.previewSceneId);
  const editId = useStore((s) => s.editSceneId);
  const transitioning = useStore((s) => !!s.transition);
  const log = useChatLog();
  const [safe, setSafe] = useSafeZones();
  const modeFor = (t: Tab) => TABS.find((x) => x[0] === t)![3];
  const setTab = (t: Tab) => { setTabRaw(t); if (modeFor(t) !== mode) actions.setMode(modeFor(t)); };
  useEffect(() => { if (modeFor(tab) !== mode) actions.setMode(modeFor(tab)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const live = (scenes.find((x) => x.id === liveId) ?? scenes[0]);
  const showStage = tab === 'scenes' || tab === 'edit' || tab === 'games';

  let panel: React.ReactNode;
  if (tab === 'scenes') {
    panel = (
      <div className="m-sec">
        <StatsStrip compact />
        <div className="sub-head"><span className="label">Scenes · tap to make it next</span></div>
        <div className="m-scenes">
          {scenes.map((sc) => {
            const on = sc.id === liveId, nx = sc.id === nextId && !on;
            return (
              <button key={sc.id} className={`m-scene${on ? ' onair' : nx ? ' isnext' : ''}`} onClick={() => actions.cue(sc.id)} aria-pressed={nx}>
                <Thumb sceneId={sc.id} w={64} /><span>{sc.name}</span>
                {on ? <span className="chip tally xs">On air</span> : nx ? <span className="chip next xs">Next</span> : <span className="chip xs">Pick</span>}
              </button>
            );
          })}
        </div>
        <div className="m-take">
          <TransitionPicker />
          <button className="btn primary take" onClick={actions.take} disabled={nextId === liveId || transitioning}>Take “{(scenes.find((x) => x.id === nextId) ?? scenes[0]).name}”</button>
        </div>
      </div>
    );
  } else if (tab === 'edit') {
    panel = (
      <>
        <div className="m-sec m-edit-head">
          <select value={editId} onChange={(e) => actions.editScene(e.target.value)} aria-label="Scene to edit">
            {scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}{sc.id === liveId ? ' (on air)' : ''}</option>)}
          </select>
          <button className="chip toggle" aria-pressed={safe} onClick={() => setSafe(!safe)}><Icon n="safe" s={14} />Safe zones</button>
        </div>
        <LayersPanel /><PropsPanel /><AudioStrip />
      </>
    );
  } else if (tab === 'games') {
    panel = (
      <>
        <div className="m-games-seg"><Seg size="full" value={game} label="Game" onChange={setGame} options={[['trivia', 'Trivia', 'trivia'], ['cards', 'Fan Cards', 'cards']]} /></div>
        <LivePanel only={game} />
      </>
    );
  } else if (tab === 'chat') panel = <LivePanel only="chat" />;
  else panel = <Insights />;

  return (
    <div className="m-app">
      <header className="m-top">
        <span className="brand"><span className="mark" /></span><EngineChip /><span className="spacer" /><LiveControl />
        <button className="icon-btn lg" onClick={() => openSheet('settings')} aria-label="Settings"><Icon n="gear" s={19} /></button>
      </header>
      <div className="m-body">
        <StreamAlerts />
        {showStage ? (
          <div className="m-stage"><FitStage>{(sw) => (tab === 'edit' ? <EditStage sw={sw} safe={safe} /> : <ProgramStage sw={sw} />)}</FitStage></div>
        ) : (
          <button className="mini-air" onClick={() => setTab('scenes')}>
            <Thumb sceneId={liveId} w={30} />
            <span><span className="chip tally xs"><span className="dot" />On air</span><strong className="small">{live.name}</strong></span>
            <Icon n="chevron" s={18} />
          </button>
        )}
        <div className={`m-panel${tab === 'chat' ? ' fill' : ''}`}>{panel}</div>
      </div>
      <nav className="m-nav" aria-label="Studio">
        {TABS.map(([id, label, icon]) => (
          <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <Icon n={icon} s={21} />{label}
            {id === 'chat' && tab !== 'chat' && log.length > 0 && <span className="badge">{log.length > 99 ? '99+' : log.length}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}
