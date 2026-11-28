import { useEffect, useRef, useState } from 'react';
import { BUSY_STATES, useOutputStatus } from '../output';
import { actions, previewDiffers, useStore, type Mode } from '../store';
import { AudioStrip } from './Audio';
import { Insights } from './Insights';
import { FitStage, Icon, Switch, Thumb, openSheet, toast, useLocal, type IconName } from './kit';
import { LayersPanel, PropsPanel } from './Layers';
import { GamesPanel } from './Games';
import { LivePanel, useUnreadChat } from './Live';
import { TransitionPicker } from './Scenes';
import { EditStage, ProgramStage, StatsStrip, StreamAlerts, useSafeZones } from './Stage';
import { EngineChip, LiveControl } from './TopBar';
import { onBack } from '../nativeApp';

type Tab = 'scenes' | 'edit' | 'games' | 'chat' | 'stats';
const TABS: [Tab, string, IconName, Mode][] = [['scenes', 'Scenes', 'scenes', 'studio'], ['edit', 'Edit', 'edit', 'studio'], ['games', 'Games', 'games', 'studio'], ['chat', 'Chat', 'chat', 'studio'], ['stats', 'Stats', 'stats', 'insights']];

/** Phones: the stream on top, one job per tab below. Works as a remote for the engine. */
export function MobileStudio() {
  const [tab, setTabRaw] = useLocal<Tab>('vss.mtab', 'scenes');
  const mode = useStore((s) => s.mode);
  const scenes = useStore((s) => s.project.scenes);
  const liveId = useStore((s) => s.project.liveSceneId);
  const previewId = useStore((s) => s.project.previewSceneId);
  const studio = useStore((s) => s.project.studioMode);
  const transitioning = useStore((s) => !!s.transition);
  const pending = useStore((s) => previewDiffers(s.project));
  const unread = useUnreadChat(tab === 'chat');
  const streaming = BUSY_STATES.includes(useOutputStatus().state);
  // The on-screen keyboard is up (typing in chat, a name, a link): the tab bar, stage and headers step
  // aside so what you type stays in view. Seen from the page getting shorter (the keyboard resizes it,
  // see the viewport meta), not from focus alone: closing the keyboard with Back keeps the focus.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const NO_KEYS = ['range', 'checkbox', 'radio', 'color', 'file', 'button', 'submit'];
    let tall = innerHeight, wide = innerWidth;
    const typingFocus = () => { const t = document.activeElement as HTMLInputElement | null; return !!t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !NO_KEYS.includes(t.type))); };
    const check = () => {
      if (innerWidth !== wide) { wide = innerWidth; tall = innerHeight; } // turned the phone
      tall = Math.max(tall, innerHeight);
      setKeyboard(typingFocus() && innerHeight < tall - 120);
    };
    const later = () => setTimeout(check, 50);
    window.addEventListener('resize', check);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => { window.removeEventListener('resize', check); document.removeEventListener('focusin', later); document.removeEventListener('focusout', later); };
  }, []);
  const [safe, setSafe] = useSafeZones();
  const modeFor = (t: Tab) => TABS.find((x) => x[0] === t)![3];
  const setTab = (t: Tab) => { setTabRaw(t); if (modeFor(t) !== mode) actions.setMode(modeFor(t)); };
  // Android Back (in the app): from any tab, back to Scenes first.
  const tabRef = useRef(tab);
  tabRef.current = tab;
  useEffect(() => onBack(() => { if (tabRef.current === 'scenes') return false; setTab('scenes'); return true; }), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (modeFor(tab) !== mode) actions.setMode(modeFor(tab)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const live = (scenes.find((x) => x.id === liveId) ?? scenes[0]);
  const showStage = tab === 'scenes' || tab === 'edit' || tab === 'games';

  let panel: React.ReactNode;
  if (tab === 'scenes') {
    panel = (
      <div className="m-sec">
        {streaming && <StatsStrip compact />}
        <div className="sub-head">
          <span className="label">{studio ? 'Scenes · tap to load into Preview' : 'Scenes · tap to put on air'}</span>
          <label className="studio-toggle small"><Switch on={studio} onChange={actions.setStudioMode} label="Studio mode" />Studio mode</label>
        </div>
        <div className="m-scenes">
          {scenes.map((sc) => {
            const on = sc.id === liveId, pv = studio && sc.id === previewId;
            return (
              <button key={sc.id} className={`m-scene${on ? ' onair' : pv ? ' isnext' : ''}`} onClick={() => actions.selectScene(sc.id)} aria-pressed={pv || on}>
                <Thumb sceneId={sc.id} w={64} /><span>{sc.name}</span>
                {on ? <span className="chip tally xs">On air</span> : pv ? <span className="chip next xs">Preview</span> : <span className="chip xs">{studio ? 'Preview' : 'Go'}</span>}
              </button>
            );
          })}
          <button className="m-scene m-scene-add" onClick={() => { const sc = actions.addScene(); toast(`Added ${sc.name}`); }} aria-label="New scene">
            <span className="m-add-ico"><Icon n="plus" s={22} /></span><span>New scene</span>
          </button>
        </div>
        <div className="m-take">
          <TransitionPicker />
          {studio && <button className="btn primary take" onClick={actions.transitionPreview} disabled={!pending || transitioning}>Transition “{(scenes.find((x) => x.id === previewId) ?? scenes[0]).name}”</button>}
        </div>
      </div>
    );
  } else if (tab === 'edit') {
    panel = (
      <>
        <div className="m-sec m-edit-head">
          <span className="m-editing">{studio
            ? <><span className="chip next xs">Preview</span><strong>{(scenes.find((x) => x.id === previewId) ?? scenes[0]).name}</strong></>
            : <><span className="chip tally xs">Live</span><strong>{live.name}</strong></>}</span>
          <button className="chip toggle" aria-pressed={safe} onClick={() => setSafe(!safe)}><Icon n="safe" s={14} />Safe zones</button>
        </div>
        <LayersPanel /><PropsPanel /><AudioStrip />
      </>
    );
  } else if (tab === 'games') {
    panel = (
      <>
        <GamesPanel />
      </>
    );
  } else if (tab === 'chat') panel = <LivePanel only="chat" />;
  else panel = <Insights />;

  return (
    <div className={`m-app${keyboard ? ' kb' : ''}`}>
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
      <nav className={`m-nav${keyboard ? ' kb' : ''}`} aria-label="Studio">
        {TABS.map(([id, label, icon]) => (
          <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <Icon n={icon} s={21} />{label}
            {id === 'chat' && unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
        ))}
      </nav>
    </div>
  );
}
