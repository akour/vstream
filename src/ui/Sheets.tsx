import { useEffect, useState } from 'react';
import { ACCENTS, setAppearance, useAppearance } from './appearance';
import { useEngineInfo } from '../control';
import { renderPerf } from '../engine';
import { gameApi, useCards, useStats, useYoutube, type YoutubeStatus } from '../games';
import { listDevices } from '../media';
import { isControl } from '../mode';
import { BUSY_STATES, outputPerf, startOutput, stopOutput, useOutputStatus } from '../output';
import { actions, useStore } from '../store';
import { Field, Icon, Kpi, Seg, Sheet, Switch, closeSheet, fmtNum, local, openSheet, setLocal, timecode, useLocal, useNow, useSheet, type IconName } from './kit';
import { micChoice, micDeviceId, saveSettings, setMicChoice, useSettings, type Settings } from './settings';
import { GAMES, GameLanguage, startGame, useGameActivity, type GameId } from './Games';
import { TiktokChat } from './Tiktok';
import { FacebookChat } from './Facebook';
import { nativeApp } from '../nativeApp';

/* ---------- YouTube account ---------- */
/** Google sends the browser back to 127.0.0.1; from another machine (the Deck's studio on the laptop or phone) that page can't load. */
const remote = !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(location.hostname);
export function YoutubeAccount({ busy }: { busy: boolean }) {
  const yt = useYoutube();
  const [creds, setCreds] = useState('');
  const [err, setErr] = useState('');
  const [confirmOff, setConfirmOff] = useState(false);
  const [started, setStarted] = useState(false);
  const [addr, setAddr] = useState('');
  const call = (p: Promise<unknown>) => p.then(() => setErr('')).catch((e) => setErr(e.message));
  if (!yt) return <p className="muted small">Connecting…</p>;
  if (!yt.configured) {
    return (
      <div className="form">
        <p className="muted small">One sign-in covers going live and reading chat for the games. First, vStream needs a Google “Desktop app” OAuth client.</p>
        {yt.deckCredentialsAvailable && <button className="btn sm" onClick={() => call(gameApi('youtube/import-deck'))}>Use Deck Studio's Google credentials</button>}
        <Field label="OAuth client JSON" hint="From Google Cloud → APIs & Services → Credentials → Desktop app → Download JSON" error={err}>
          <textarea rows={2} value={creds} onChange={(e) => setCreds(e.target.value)} placeholder='{"installed": {"client_id": …}}' aria-label="OAuth client JSON" spellCheck={false} />
        </Field>
        {creds.trim() && <button className="btn sm primary" onClick={() => call(gameApi('youtube/credentials', 'PUT', { credentialDocument: creds }).then(() => setCreds('')))}>Save credentials</button>}
      </div>
    );
  }
  if (!yt.connected || yt.needsReauth) {
    return (
      <div className="form">
        <div className="acct">
          <div><strong>{yt.needsReauth ? 'Sign in again to allow streaming' : 'Not signed in'}</strong><span className="muted small">Opens Google's sign-in in a new tab.</span></div>
          <button className="btn sm primary yt" onClick={() => { window.open('/api/youtube/connect', '_blank'); setStarted(true); }}><Icon n="youtube" s={16} />Sign in with Google</button>
        </div>
        {remote && started && (
          <details className="more">
            <summary>Google's page said “This site can't be reached”?</summary>
            <div className="tips">
            <span>This studio runs on another machine, and Google returns to <span className="mono">127.0.0.1</span>. On the laptop vStream catches that by itself; on a phone or another computer, copy that page's whole address and paste it here.</span>
            <div className="input-row" style={{ width: '100%' }}>
              <input value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="http://127.0.0.1:4410/oauth/youtube/callback?…" aria-label="Address from the Google sign-in page" spellCheck={false} />
              <button className="btn sm primary" disabled={!addr.trim()} onClick={() => call(gameApi('youtube/finish', 'POST', { address: addr }).then(() => { setAddr(''); setStarted(false); }))}>Finish</button>
            </div>
            </div>
          </details>
        )}
        {err && <p className="field-err">{err}</p>}
      </div>
    );
  }
  return (
    <div className="acct">
      <span className="av lg yt-av"><Icon n="youtube" s={20} /></span>
      <div><strong>{yt.channelTitle || 'YouTube connected'}</strong><span className="muted small">Going live and chat games use this channel.</span></div>
      {confirmOff
        ? <span className="confirm">Disconnect? <button className="btn sm live" onClick={() => { setConfirmOff(false); call(gameApi('youtube/disconnect')); }}>Yes</button><button className="btn sm ghost" onClick={() => setConfirmOff(false)}>No</button></span>
        : <button className="btn sm" disabled={busy} onClick={() => setConfirmOff(true)}>Disconnect</button>}
      {err && <p className="field-err">{err}</p>}
    </div>
  );
}

const PHASE: Record<YoutubeStatus['broadcast']['phase'], string> = {
  idle: '', 'waiting-feed': 'Waiting for YouTube to receive the picture…', creating: 'Creating the broadcast and going live…',
  live: 'Live on YouTube', ending: 'Ending the broadcast…', ended: 'Broadcast ended', error: 'YouTube problem',
};
export function BroadcastStatus() {
  const b = useYoutube()?.broadcast;
  if (!b || b.phase === 'idle') return null;
  return (
    <div className={`note${b.phase === 'error' ? ' warn' : ''}`}>
      <Icon n={b.phase === 'error' ? 'warn' : 'youtube'} s={16} />
      <div>{PHASE[b.phase]}{b.title && b.phase !== 'error' && ` · ${b.title}`}
        {b.watchUrl && (b.phase === 'live' || b.phase === 'ended') && <> · <a className="link" href={b.watchUrl} target="_blank" rel="noreferrer">Open on YouTube</a></>}
        {b.error && <div className="field-err">{b.error}</div>}</div>
    </div>
  );
}

/* ---------- go live ---------- */
type Check = { st: 'ok' | 'warn' | 'bad'; label: string; detail: string };
const DESTINATIONS: [Settings['destination'], string, IconName][] = [['youtube', 'YouTube', 'youtube'], ['tiktok', 'TikTok', 'tiktok'], ['facebook', 'Facebook', 'facebook'], ['rtmp', 'Custom RTMP', 'globe'], ['file', 'Test recording', 'rec']];

function GoLiveSheet() {
  const s = useSettings();
  const yt = useYoutube();
  const engine = useEngineInfo();
  const scenes = useStore((st) => st.project.scenes);
  const liveId = useStore((st) => st.project.liveSceneId);
  const cards = useCards();
  const activity = useGameActivity();
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState(micChoice());
  const [open, setOpen] = useState(liveId);
  const [startWith, setStartWith] = useState<GameId | ''>(() => local<GameId | ''>('vss.goGame', local('vss.goTrivia', false) ? 'trivia' : ''));
  const [machine, setMachine] = useState(() => cards?.running ?? true);
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const [starting, setStarting] = useState(false);
  useEffect(() => { listDevices('audioinput').then(setMics).catch(() => {}); }, []);
  if (!s) return <Sheet title="Go live"><div className="empty sm"><span className="spin" />Loading your settings…</div></Sheet>;
  const save = (patch: Partial<Settings> & { streamKey?: string; tiktokKey?: string; facebookKey?: string }) => saveSettings(patch).then(setErr);
  const dest = s.destination;
  // A half-typed key belongs to the destination it was typed for.
  const pickDest = (v: Settings['destination']) => { if (v !== dest) { setKey(''); void save({ destination: v }); } };
  const ytReady = !!yt?.connected && !yt.needsReauth;
  const openScene = scenes.find((sc) => sc.id === open) ?? scenes[0];
  const micName = mic === 'none' ? '' : mic ? mics.find((d) => d.deviceId === mic)?.label || 'Selected microphone' : 'System default';
  const checks: Check[] = [
    isControl()
      ? engine.state === 'running' ? { st: 'ok', label: 'Engine ready', detail: 'Draws and sends the stream; this window only controls it' } : { st: 'bad', label: 'The engine is not running', detail: engine.error || 'It starts by itself; give it a moment.' }
      : { st: 'ok', label: 'This window makes the stream', detail: 'Keep it open while you stream' },
    dest === 'youtube' ? (ytReady ? { st: 'ok', label: 'YouTube connected', detail: yt?.channelTitle || 'Signed in' } : { st: 'bad', label: "YouTube isn't connected", detail: 'Sign in below, or start with a test recording.' })
      : dest === 'tiktok' ? (s.hasTiktokKey && s.tiktokUrl ? { st: 'ok', label: 'TikTok server and key saved', detail: s.tiktokUrl } : { st: 'bad', label: 'TikTok server URL and stream key needed', detail: 'Copy them from TikTok LIVE Studio.' })
      : dest === 'facebook' ? (s.hasFacebookKey ? { st: 'ok', label: 'Facebook stream key saved', detail: 'After you start, press Go live in Facebook Live Producer if it asks.' } : { st: 'bad', label: 'Facebook stream key needed', detail: 'Copy it from Facebook Live Producer → Streaming software.' })
      : dest === 'rtmp' ? (s.hasStreamKey && s.rtmpUrl ? { st: 'ok', label: 'Server and key saved', detail: s.rtmpUrl } : { st: 'bad', label: 'Server and stream key needed', detail: 'Paste what your platform gives you.' })
        : { st: 'ok', label: 'Test recording', detail: 'Saved on this machine; nobody sees it' },
    mic === 'none' ? { st: 'warn', label: 'No microphone', detail: 'The stream will have no voice.' } : { st: 'ok', label: 'Microphone', detail: micName },
    openScene.layers.length ? { st: 'ok', label: `Opens on “${openScene.name}”`, detail: `${openScene.layers.length} layer${openScene.layers.length === 1 ? '' : 's'}` } : { st: 'warn', label: `“${openScene.name}” is empty`, detail: 'Viewers see a blank screen until you switch.' },
  ];
  const blocked = checks.some((c) => c.st === 'bad');
  const badCount = checks.filter((c) => c.st === 'bad').length;
  const go = async () => {
    setStarting(true);
    setMicChoice(mic);
    setLocal('vss.goGame', startWith);
    if (open !== liveId) actions.putOnAir(open);
    if (cards && machine !== cards.running) gameApi(`games/cards/${machine ? 'start' : 'stop'}`).catch(() => {});
    if (startWith && !activity[startWith]) void startGame(startWith);
    actions.setMode('studio');
    closeSheet();
    await startOutput({ micDeviceId: micDeviceId(), quality: s.quality });
  };
  const label = dest === 'youtube' ? `Go live · ${s.youtubePrivacy[0].toUpperCase()}${s.youtubePrivacy.slice(1)}` : dest === 'tiktok' ? 'Go live on TikTok' : dest === 'facebook' ? 'Go live on Facebook' : dest === 'rtmp' ? 'Go live' : 'Start test recording';
  return (
    <Sheet title="Go live" sub="Check the basics. You can switch scenes and run the games while you're live." wide
      foot={<>
        <span className={`hint${blocked ? ' bad' : ''}`}>{blocked ? `Fix ${badCount === 1 ? 'the item' : `the ${badCount} items`} marked ✕ below to go live.` : dest === 'youtube' && s.youtubePrivacy === 'public' ? 'Public: anyone can find it the moment it starts.' : dest === 'file' ? 'Records exactly like a real stream, without going out.' : ''}</span>
        <button className="btn ghost" onClick={closeSheet}>Cancel</button>
        <button className={`btn ${dest === 'file' ? 'primary' : 'live'}`} disabled={blocked || starting} onClick={go}><span className="dot" />{label}</button>
      </>}>
      <Field label="Where to">
        <div className="dest-grid" role="radiogroup" aria-label="Where to stream">
          {DESTINATIONS.map(([id, name, icon]) => (
            <button key={id} type="button" role="radio" aria-checked={dest === id} className={`dest${dest === id ? ' on' : ''}`} onClick={() => pickDest(id)}>
              <Icon n={icon} s={20} /><span>{name}</span>
            </button>
          ))}
        </div>
      </Field>
      {dest === 'youtube' && (ytReady ? (
        <div className="grid2">
          <Field label="Title"><input defaultValue={s.youtubeTitle} key={s.youtubeTitle} maxLength={100} aria-label="Stream title" onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== s.youtubeTitle && save({ youtubeTitle: e.target.value.trim() })} /></Field>
          <Field label="Who can watch">
            <select value={s.youtubePrivacy} onChange={(e) => save({ youtubePrivacy: e.target.value as Settings['youtubePrivacy'] })} aria-label="Who can watch">
              <option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option>
            </select>
          </Field>
        </div>
      ) : <YoutubeAccount busy={false} />)}
      {dest === 'tiktok' && (<>
        <div className="grid2">
          <Field label="Server URL" hint="TikTok LIVE Studio → Go LIVE → Stream key / server URL.">
            <input defaultValue={s.tiktokUrl} key={s.tiktokUrl} placeholder="rtmp://push-rtmp-….tiktokcdn.com/game/" aria-label="TikTok server URL" onBlur={(e) => e.target.value.trim() !== s.tiktokUrl && save({ tiktokUrl: e.target.value })} />
          </Field>
          <Field label={<>Stream key {s.hasTiktokKey && <em className="ok-t">· saved</em>}</>} hint="TikTok often makes a new key for each LIVE. Stays in vStream's backend.">
            <div className="input-row">
              <input type="password" autoComplete="off" value={key} placeholder={s.hasTiktokKey ? 'Paste to replace' : 'Paste your stream key'} onChange={(e) => setKey(e.target.value)} aria-label="TikTok stream key" />
              <button className="btn sm" disabled={!key.trim()} onClick={async () => { await save({ tiktokKey: key }); setKey(''); }}>Save</button>
            </div>
          </Field>
        </div>
        <Field label="TikTok chat" hint="Your @username: the games read your LIVE chat. Connects by itself once you're live."><TiktokChat /></Field>
      </>)}
      {dest === 'facebook' && (
        <div className="grid2">
          <Field label={<>Stream key {s.hasFacebookKey && <em className="ok-t">· saved</em>}</>} hint="facebook.com/live/producer → Streaming software. Turn on “Use a persistent stream key” to save it once.">
            <div className="input-row">
              <input type="password" autoComplete="off" value={key} placeholder={s.hasFacebookKey ? 'Paste to replace' : 'Paste your stream key'} onChange={(e) => setKey(e.target.value)} aria-label="Facebook stream key" />
              <button className="btn sm" disabled={!key.trim()} onClick={async () => { await save({ facebookKey: key }); setKey(''); }}>Save</button>
            </div>
          </Field>
          <Field label="Server URL" hint="The same for everyone; change it only if Facebook shows a different one.">
            <input defaultValue={s.facebookUrl} key={s.facebookUrl} aria-label="Facebook server URL" onBlur={(e) => e.target.value.trim() !== s.facebookUrl && save({ facebookUrl: e.target.value })} />
          </Field>
        </div>
      )}
      {dest === 'facebook' && <Field label="Facebook chat" hint="For the games and the host bot. In Live Producer, choose to go live on your Page. Connects by itself once you're live."><FacebookChat /></Field>}
      {dest === 'rtmp' && (
        <div className="grid2">
          <Field label="Server URL"><input defaultValue={s.rtmpUrl} placeholder="rtmp://live.example.com/app" aria-label="Server URL" onBlur={(e) => e.target.value !== s.rtmpUrl && save({ rtmpUrl: e.target.value })} /></Field>
          <Field label={<>Stream key {s.hasStreamKey && <em className="ok-t">· saved</em>}</>} hint="Stays in vStream's backend; never shown again.">
            <div className="input-row">
              <input type="password" autoComplete="off" value={key} placeholder={s.hasStreamKey ? 'Paste to replace' : 'Paste your stream key'} onChange={(e) => setKey(e.target.value)} aria-label="Stream key" />
              <button className="btn sm" disabled={!key.trim()} onClick={async () => { await save({ streamKey: key }); setKey(''); }}>Save</button>
            </div>
          </Field>
        </div>
      )}
      <div className="grid2">
        <Field label="Open on">
          <select value={open} onChange={(e) => setOpen(e.target.value)} aria-label="Opening scene">{scenes.map((sc) => <option key={sc.id} value={sc.id}>{sc.name}{sc.id === liveId ? ' (on air now)' : ''}</option>)}</select>
        </Field>
        <Field label="Microphone">
          <select value={mic} onChange={(e) => setMic(e.target.value)} aria-label="Microphone">
            <option value="">System default</option><option value="none">No microphone</option>
            {mics.filter((d) => d.deviceId && d.deviceId !== 'default').map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </Field>
      </div>
      <div className="opt-row"><span>Start a game with the stream</span>
        <select value={startWith} onChange={(e) => setStartWith(e.target.value as GameId | '')} aria-label="Game to start with the stream" className="sel-sm">
          <option value="">No game</option>
          {GAMES.filter((g) => g.id !== 'cards').map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select></div>
      <GameLanguage hint={false} />
      <div className="opt-row"><span>Fan Cards machine on</span><Switch on={machine} onChange={setMachine} label="Fan Cards machine" /></div>
      <ul className="checks" aria-label="Before you go live">
        {checks.map((c, i) => (
          <li key={i}><span className={`ck ${c.st}`}><Icon n={c.st === 'ok' ? 'check' : c.st === 'warn' ? 'warn' : 'x'} s={13} /></span>
            <div><strong>{c.label}</strong><span className="muted">{c.detail}</span></div></li>
        ))}
      </ul>
      {err && <p className="field-err">{err}</p>}
    </Sheet>
  );
}

function EndSheet() {
  const out = useOutputStatus();
  const stats = useStats();
  const now = useNow(1000);
  const test = out.destination === 'file';
  const starting = out.state === 'connecting' || out.state === 'starting';
  const secs = out.startedAt ? Math.max(0, (now - out.startedAt) / 1000) : 0;
  return (
    <Sheet title={starting ? 'Stop starting?' : test ? 'Stop the recording?' : 'End the stream?'}
      sub={starting ? 'The stream is still connecting.' : test ? 'Your test recording is saved.' : 'Viewers see that the stream ended. YouTube keeps the replay.'}
      foot={<>
        <button className="btn ghost" onClick={closeSheet}>{test ? 'Keep recording' : 'Keep streaming'}</button>
        <button className="btn live" onClick={() => { closeSheet(); stopOutput(); }}>{test ? 'Stop recording' : starting ? 'Stop' : 'End stream'}</button>
      </>}>
      <div className={`kpis ${test ? 'k2' : 'k3'}`}>
        <Kpi k={test ? 'Recording' : 'On air'} v={<span className="mono">{timecode(secs)}</span>} />
        {!test && <Kpi k="Watching" v={fmtNum(stats?.summary?.viewers)} />}
        <Kpi k="Messages" v={fmtNum(stats?.summary?.messages ?? 0)} />
      </div>
    </Sheet>
  );
}

/* ---------- settings ---------- */
function PerfLine({ busy }: { busy: boolean }) {
  const [remote, setRemote] = useState<{ render: ReturnType<typeof renderPerf>; output: typeof outputPerf } | null>(null);
  useNow(1000);
  useEffect(() => {
    if (!isControl()) return;
    const t = setInterval(() => fetch('/api/diag').then((r) => r.json()).then((d) => setRemote(d.studio?.render ? d.studio : null)).catch(() => {}), 1000);
    return () => clearInterval(t);
  }, []);
  if (isControl() && !remote) return null;
  const r = isControl() ? remote!.render : renderPerf();
  const o = isControl() ? remote!.output : outputPerf;
  const bad = r.fps < 28 || r.late > 5;
  return <p className={bad ? 'field-err' : 'field-h'}>{isControl() ? 'Engine' : 'This window'}: {r.fps} fps · {r.late}% late frames · worst gap {r.worstMs} ms{busy && ` · ${o.sent} frames sent, ${o.dropped} repeated`}</p>;
}

type SettingsTab = 'stream' | 'accounts' | 'look';

function SettingsSheet() {
  const s = useSettings();
  const out = useOutputStatus();
  const engine = useEngineInfo();
  const transition = useStore((st) => st.project.transition);
  const [err, setErr] = useState('');
  const [saved, setTab] = useLocal<SettingsTab>('vss.setTab', 'stream');
  const tab: SettingsTab = ['stream', 'accounts', 'look'].includes(saved) ? saved : 'stream';
  const busy = BUSY_STATES.includes(out.state);
  const orientation = useStore((st) => st.project.orientation ?? 'portrait');
  if (!s) return <Sheet title="Settings"><div className="empty sm"><span className="spin" />Loading…</div></Sheet>;
  const save = (patch: Partial<Settings>) => saveSettings(patch).then(setErr);
  return (
    <Sheet title="Settings" wide>
      <Seg size="full" value={tab} label="Settings section" onChange={setTab} options={[['stream', 'Stream', 'cloud'], ['accounts', 'Accounts', 'users'], ['look', 'Look', 'sparkle']]} />
      {tab === 'stream' && <>
      <section className="set-sec">
        <h3>Where your stream is made</h3>
        <div className="radio-cards" role="radiogroup" aria-label="Where your stream is made">
          {([['server', 'vStream engine', 'cloud', "Runs in the background on the machine that runs vStream (this laptop or your Steam Deck). This window only controls it, so closing it never stops the stream."],
            ['window', 'This window', 'monitor', 'The window draws and encodes the stream itself. Needed for camera and screen-share layers today.']] as const).map(([id, name, icon, desc]) => (
            <button key={id} type="button" role="radio" aria-checked={s.engine === id} className={`rcard${s.engine === id ? ' on' : ''}`} disabled={busy}
              onClick={async () => { if (s.engine === id) return; const e = await saveSettings({ engine: id }); if (e) setErr(e); else location.reload(); }}>
              {id === 'server' && <span className="chip cue xs">Recommended</span>}<Icon n={icon} s={22} /><strong>{name}</strong><span>{desc}</span>
            </button>
          ))}
        </div>
        {s.engine === 'server' && <p className={engine.state === 'running' ? 'field-h' : 'field-err'}>Engine {{ running: 'running', starting: 'starting…', down: 'not running', unknown: 'connecting…' }[engine.state]}{engine.error ? ` · ${engine.error}` : ''}</p>}
        <PerfLine busy={busy} />
        {busy && <p className="field-h">End the stream to switch.</p>}
      </section>
      <section className="set-sec">
        <h3>Picture</h3>
        <Field label="Shape" hint={busy ? 'End the stream to switch.' : 'Switching moves every layer to fit the new stage; check your scenes after.'}>
          <Seg size="full" value={orientation} label="Shape" disabled={busy} onChange={(o) => actions.setOrientation(o)} options={[['portrait', 'Vertical 9:16'], ['landscape', 'Landscape 16:9']]} />
        </Field>
        <div className="grid2">
          <Field label="Quality" hint="720p keeps a steady 30 fps on most machines.">
            <Seg size="full" value={s.quality} label="Quality" disabled={busy} onChange={(quality) => save({ quality })} options={[[1280, '720p'], [1920, '1080p']]} />
          </Field>
          <Field label="Bitrate (kbps)" hint="6000 suits 720p; 9000 suits 1080p.">
            <input type="number" min={1000} max={20000} step={500} defaultValue={s.videoBitrateKbps} key={s.videoBitrateKbps} disabled={busy} aria-label="Bitrate"
              onBlur={(e) => +e.target.value !== s.videoBitrateKbps && save({ videoBitrateKbps: +e.target.value })} />
          </Field>
        </div>
        <Field label="Encoder">
          <select value={s.encoder} disabled={busy} onChange={(e) => save({ encoder: e.target.value as Settings['encoder'] })} aria-label="Encoder">
            <option value="h264_vaapi">Graphics chip: Intel / AMD (VAAPI)</option>
            <option value="h264_nvenc">Graphics chip: NVIDIA (NVENC)</option>
            <option value="libx264">Processor (x264)</option>
          </select>
        </Field>
      </section>
      <section className="set-sec">
        <h3>Transitions</h3>
        <div className="opt-row"><span>Style</span><Seg size="sm" value={transition.kind} label="Transition" onChange={(k) => actions.setTransition(k)} options={[['cut', 'Cut'], ['fade', 'Fade'], ['slide', 'Slide']]} /></div>
        {transition.kind !== 'cut' && (
          <Field label="Length" aside={<span className="mono">{transition.durationMs} ms</span>}>
            <input type="range" min={150} max={2000} step={50} value={transition.durationMs} onChange={(e) => actions.setTransition(transition.kind, +e.target.value)} aria-label="Transition length" />
          </Field>
        )}
      </section>
      </>}
      {tab === 'accounts' && <>
        <section className="set-sec"><h3>YouTube</h3><YoutubeAccount busy={busy} /><BroadcastStatus /></section>
        <section className="set-sec"><h3>TikTok</h3>
          <p className="field-h">Chat for the games: just your @username, no sign-in. The stream key and server go in Go live → TikTok.</p>
          <TiktokChat />
        </section>
        <section className="set-sec"><h3>Facebook</h3>
          <p className="field-h">Chat for the games and the host bot. The stream key goes in Go live → Facebook.</p>
          <FacebookChat />
        </section>
      </>}
      {tab === 'look' && <>
        {nativeApp() && (
          <section className="set-sec"><h3>This app</h3>
            <div className="opt-row"><span>Studio: <span className="mono">{nativeApp()!.address().replace(/^https?:\/\//, '').replace(/\/$/, '')}</span></span>
              <button className="btn sm" onClick={() => nativeApp()!.changeAddress()}>Change</button></div>
            <p className="field-h">vStream for Android v{nativeApp()!.version()}. The screen stays on while you're live.</p>
          </section>
        )}
        <AppearanceSection />
        <section className="set-sec"><button className="btn sm" onClick={() => openSheet('shortcuts')}><Icon n="kbd" s={15} />Keyboard shortcuts</button></section>
      </>}
      {err && <p className="field-err">{err}</p>}
    </Sheet>
  );
}

function AppearanceSection() {
  const a = useAppearance();
  return (
    <section className="set-sec">
      <h3>Appearance</h3>
      <div className="opt-row"><span>Theme</span><Seg size="sm" value={a.theme} label="Theme" onChange={(theme) => setAppearance({ theme })} options={[['dark', 'Dark'], ['light', 'Light'], ['system', 'System']]} /></div>
      <div className="opt-row"><span>Accent</span>
        <div className="swatches" role="radiogroup" aria-label="Accent color">
          {ACCENTS.map(([c, name]) => <button key={c} type="button" role="radio" aria-checked={a.accent.toLowerCase() === c.toLowerCase()} aria-label={name} title={name} className={`sw${a.accent.toLowerCase() === c.toLowerCase() ? ' on' : ''}`} style={{ background: c }} onClick={() => setAppearance({ accent: c })} />)}
          <label className="sw custom" title="Any color"><input type="color" value={a.accent} onChange={(e) => setAppearance({ accent: e.target.value })} aria-label="Any accent color" /></label>
        </div>
      </div>
      <div className="opt-row"><span>Size</span><Seg size="sm" value={a.size} label="Size" onChange={(size) => setAppearance({ size })} options={[['compact', 'Compact'], ['normal', 'Normal'], ['large', 'Large']]} /></div>
      <p className="field-h">Saved on this device. It changes only how vStream looks here, never the stream.</p>
    </section>
  );
}

function ShortcutsSheet() {
  const keys: [string, string[]][] = [
    ['Transition: put Preview on air (studio mode)', ['Space']], ['Pick a scene: into Preview (studio mode) or on air', ['1', '–', '9']], ['Switch to the studio or Insights', ['S', 'I']],
    ['Nudge the selected layer', ['←', '↑', '→', '↓']], ['Nudge by 10 px', ['Shift', '+ arrows']], ['Remove the selected layer', ['Delete']],
    ['Keep the shape while resizing', ['Shift', '+ drag']], ['Place without snapping', ['Alt', '+ drag']], ['Close or deselect', ['Esc']], ['Show this list', ['?']],
  ];
  return <Sheet title="Keyboard shortcuts"><ul className="keys">{keys.map(([t, ks]) => <li key={t}><span>{t}</span><span>{ks.map((k) => <kbd key={k}>{k}</kbd>)}</span></li>)}</ul></Sheet>;
}

export function Sheets() {
  const sheet = useSheet();
  if (sheet === 'golive') return <GoLiveSheet />;
  if (sheet === 'end') return <EndSheet />;
  if (sheet === 'settings') return <SettingsSheet />;
  if (sheet === 'shortcuts') return <ShortcutsSheet />;
  return null;
}
