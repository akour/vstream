import { useEffect, useRef, useState } from 'react';
import { RARITY } from '../cards';
import { gameApi, serverNow, useCards, useChatLog, useTrivia, useYoutube, type ChatMsg, type TriviaSettings, type TriviaState, useFirst } from '../games';
import { BUSY_STATES, useOutputStatus } from '../output';
import { actions, useStore } from '../store';
import type { Layer } from '../types';
import { Avatar, Field, Icon, RoleBadge, Seg, Switch, toast, useLocal, useNow } from './kit';
import { addSource, TYPE_LABEL } from './Layers';

/** A button that asks once more before doing something you can't undo. */
function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button className="link small" onClick={() => setAsk(true)}>{label}</button>;
  return (
    <span className="confirm">{confirm}
      <button className="btn sm live" onClick={() => { setAsk(false); onConfirm(); }}>Yes</button>
      <button className="btn sm ghost" onClick={() => setAsk(false)}>No</button>
    </span>
  );
}

const isTrivia = (l: Layer) => l.type === 'plugin' && l.pluginId === 'trivia' && l.visible;
const isCards = (l: Layer) => l.type === 'game' && l.game === 'cards' && l.visible;
const isFirst = (l: Layer) => l.type === 'plugin' && l.pluginId === 'first' && l.visible;

/** The game runs, but its layer isn't on air: say so and offer the fix. */
function OnAirWarning({ kind }: { kind: 'trivia' | 'cards' | 'first' }) {
  const scenes = useStore((s) => s.project.scenes);
  const liveId = useStore((s) => s.project.liveSceneId);
  const test = kind === 'trivia' ? isTrivia : kind === 'first' ? isFirst : isCards;
  const live = (scenes.find((x) => x.id === liveId) ?? scenes[0]);
  if (live.layers.some(test)) return null;
  const other = scenes.find((sc) => sc.id !== liveId && sc.layers.some(test));
  return (
    <div className="note warn"><Icon n="warn" s={16} />
      <div><strong>{TYPE_LABEL[kind]} isn't in “{live.name}”.</strong> Viewers can still play, but they can't see it.{' '}
        {other ? <button className="link" onClick={() => actions.putOnAir(other.id)}>Put “{other.name}” on air</button>
          : <button className="link" onClick={() => { addSource(kind, liveId); toast(`Added ${TYPE_LABEL[kind]} to ${live.name}`); }}>Add it to this scene</button>}
      </div>
    </div>
  );
}

/* ---------- chat ---------- */
const CHAT_STATE: Record<string, string> = { connecting: 'Connecting to chat…', live: 'Reading your YouTube chat', reconnecting: 'Reconnecting to chat…', ended: 'Chat ended', error: 'Chat problem' };

function ChatSource() {
  const yt = useYoutube();
  const out = useOutputStatus();
  const trivia = useTrivia();
  const c = yt?.chat;
  const busy = BUSY_STATES.includes(out.state);
  const testers = trivia?.testPlayers ?? 0;
  const setTesters = (n: number) => gameApi('games/test-players', 'PUT', { count: n }).then(() => toast(n ? `${n} test viewers are playing` : 'Test viewers left')).catch((e) => toast(e.message, 'bad'));
  return (
    <div className="chat-source">
      {c && c.state !== 'off'
        ? <span className={`chip xs ${c.state === 'live' ? 'next' : c.state === 'error' ? 'tally' : 'cue'}`}>{c.state === 'live' ? <span className="dot" /> : null}{CHAT_STATE[c.state]}</span>
        : yt?.connected
          ? <button className="link small" onClick={() => gameApi('youtube/chat/start', 'POST', {}).then(() => toast('Connecting to your live chat')).catch((e) => toast(e.message, 'bad'))} title="For a live you started elsewhere, or after the connection dropped">Connect to my live chat</button>
          : <span className="muted small">YouTube chat connects when you go live on YouTube.</span>}
      {!busy && (
        <label className="testers"><span>Test viewers</span><Switch on={testers > 0} onChange={(on) => setTesters(on ? 8 : 0)} label="Test viewers" /></label>
      )}
      {c?.error && c.state !== 'live' && <span className="field-err">{c.error}</span>}
    </div>
  );
}

function ChatPanel() {
  const log = useChatLog();
  const yt = useYoutube();
  const listRef = useRef<HTMLDivElement>(null);
  const [stick, setStick] = useState(true);
  const [text, setText] = useState('');
  useEffect(() => { const el = listRef.current; if (el && stick) el.scrollTop = el.scrollHeight; }, [log, stick]);
  const onScroll = () => { const el = listRef.current!; setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 40); };
  const show = (m: ChatMsg) => gameApi('chat/highlight', 'POST', { id: m.id, author: m.author, text: m.text, role: m.role }).then(() => toast(`Showing ${m.author}'s message on stream`)).catch((e) => toast(e.message, 'bad'));
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    gameApi('chat/test', 'POST', { author: yt?.channelTitle || 'You', text: text.trim(), role: 'host' }).catch((err) => toast(err.message, 'bad'));
    setText('');
    setStick(true);
  };
  return (
    <div className="chat">
      <ChatSource />
      <div className="chat-list" ref={listRef} onScroll={onScroll}>
        {log.length === 0 ? (
          <div className="empty"><Icon n="chat" s={28} /><strong>No messages yet</strong><span>Your YouTube chat shows up here while you're live. Turn on test viewers to rehearse the games.</span></div>
        ) : log.map((m) => (
          <div key={m.id} className={`msg${m.role === 'host' ? ' host' : ''}`}>
            <Avatar name={m.author} photo={m.photo} />
            <div className="msg-body">
              <span className={`msg-name ${m.role || ''}`}>{m.author}<RoleBadge role={m.role} />{m.source === 'test' && <span className="role test">Test</span>}</span>
              <span className="msg-text">{m.text}</span>
            </div>
            <button className="msg-act" onClick={() => show(m)} title="Show on stream for 8 seconds" aria-label={`Show ${m.author}'s message on stream`}><Icon n="pin" s={15} /></button>
          </div>
        ))}
      </div>
      {!stick && <button className="jump" onClick={() => setStick(true)}>New messages<Icon n="down" s={14} /></button>}
      <form className="composer" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Test message: games see it, YouTube doesn't" maxLength={200} autoComplete="off" aria-label="Test chat message" />
        <button className="btn sm primary" disabled={!text.trim()}>Send</button>
      </form>
    </div>
  );
}

/* ---------- trivia ---------- */
const PHASE: Record<TriviaState['phase'], string> = {
  idle: 'Not running', loading: 'Loading a question…', question: 'Question open', checking: 'Waiting for late answers', waiting: 'Waiting for a first answer',
  reveal: 'Showing the answer', leaderboard: 'Showing the leaderboard', finished: 'Game over',
};

function TriviaSettingsForm({ s }: { s: TriviaSettings }) {
  const [cats, setCats] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { gameApi('games/trivia/categories', 'GET').then(setCats).catch(() => {}); }, []);
  const set = (patch: Partial<TriviaSettings>) => gameApi('games/trivia/settings', 'PUT', patch).catch((e) => toast(e.message, 'bad'));
  const num = (key: keyof TriviaSettings, label: string, min: number, max: number, hint?: string) => (
    <Field label={label} hint={hint}>
      <input type="number" min={min} max={max} defaultValue={s[key] as number} key={`${key}-${s[key]}`} aria-label={label}
        onBlur={(e) => +e.target.value !== s[key] && set({ [key]: +e.target.value })} />
    </Field>
  );
  return (
    <details className="more">
      <summary>Trivia settings</summary>
      <div className="form">
        <div className="grid2">
          {num('questionSeconds', 'Time to answer (s)', 5, 120)}
          {num('rounds', 'Rounds (0 = endless)', 0, 500)}
          {num('revealSeconds', 'Show the answer (s)', 2, 60)}
          {num('leaderboardSeconds', 'Leaderboard (s)', 0, 60)}
        </div>
        {num('delaySeconds', 'Stream delay (s)', 0, 60, 'How far behind viewers see the stream. Answers within this extra time still count. YouTube ultra-low latency ≈ 2–5 s, low ≈ 5–10 s, normal ≈ 15–30 s.')}
        <div className="grid2">
          <Field label="Difficulty">
            <select value={s.difficulty} onChange={(e) => set({ difficulty: e.target.value as TriviaSettings['difficulty'] })} aria-label="Difficulty">
              <option value="">Any</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
            </select>
          </Field>
          <Field label="Category">
            <select value={s.category} onChange={(e) => set({ category: +e.target.value })} aria-label="Category">
              <option value={0}>Any category</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="opt-row"><span>Hold each question until someone answers</span><Switch on={s.waitForAnswer} onChange={(waitForAnswer) => set({ waitForAnswer })} label="Hold each question" /></div>
        {s.waitForAnswer && num('lastCallSeconds', 'Last call after the first answer (s)', 3, 60)}
        <p className="field-h">Questions come from the Open Trivia Database.</p>
      </div>
    </details>
  );
}

function TriviaPanel() {
  const t = useTrivia();
  const now = useNow(250);
  if (!t) return <div className="empty sm"><span className="spin" />Connecting…</div>;
  const run = (p: string) => gameApi(`games/trivia/${p}`).catch((e) => toast(e.message, 'bad'));
  const running = !['idle', 'finished'].includes(t.phase);
  const open = ['question', 'checking', 'waiting'].includes(t.phase);
  const left = Math.max(0, Math.ceil((t.closesAt - serverNow()) / 1000));
  const total = t.settings.questionSeconds;
  const counts = t.result?.counts;
  const sum = counts ? counts.reduce((a, b) => a + b, 0) : 0;
  const r = open ? t.rejected : t.lastRejected;
  void now;
  return (
    <div className="game">
      <div className="game-status">
        <span className={`chip ${running ? 'cue' : ''}`}>{running && <span className="dot pulse" />}{PHASE[t.phase]}</span>
        {t.round > 0 && <span className="muted small">Round {t.round}{t.rounds ? ` of ${t.rounds}` : ''}</span>}
      </div>
      <OnAirWarning kind="trivia" />
      {t.question && running ? (
        <div className="q-card">
          <span className="muted small">{t.question.category}</span>
          <p className="q-text">{t.question.text}</p>
          {t.phase === 'question' && <div className="q-timer"><i style={{ width: `${Math.min(100, (left / total) * 100)}%` }} /></div>}
          <ul className="q-opts">
            {t.question.answers.map((a, i) => {
              const right = t.result && i === t.result.correct;
              const pct = counts && sum ? (counts[i] / sum) * 100 : 0;
              return <li key={i} className={right ? 'right' : ''}><i style={{ width: `${pct}%` }} /><b>{'ABCD'[i]}</b><span className="q-a">{a}</span>{counts && <span className="mono small">{counts[i]}</span>}</li>;
            })}
          </ul>
          <p className="muted small">
            {t.phase === 'question' && `${left}s left${t.lastCall ? ' (last call)' : ''} · `}{t.phase === 'waiting' && 'Holding until someone answers · '}
            {t.answered} answered{t.result && ` · ${t.result.correctCount} of ${t.result.total} right`}
          </p>
        </div>
      ) : (
        <div className="empty sm"><Icon n="trivia" s={26} /><span>Questions run on their own: {total} seconds to answer, then the answer, then the leaderboard.</span></div>
      )}
      <div className="btn-row">
        {!running
          ? <button className="btn primary" onClick={() => run('start')}><Icon n="play" s={15} />Start trivia</button>
          : <><button className="btn" onClick={() => run('next')}>{open ? 'Reveal now' : 'Next question'}</button><button className="btn ghost danger-t" onClick={() => run('stop')}>Stop</button></>}
      </div>
      {t.error && <p className="field-err">{t.error}</p>}
      {r && (r.late > 0 || r.notAnswer > 0) && (
        <p className={r.late ? 'field-err' : 'field-h'}>
          {r.late > 0 && `${r.late} answer${r.late === 1 ? '' : 's'} came too late. Viewers see the stream later than the delay allows: raise “Stream delay” (try +5 s). `}
          {r.notAnswer > 0 && `${r.notAnswer} chat message${r.notAnswer === 1 ? " wasn't an answer" : "s weren't answers"}.`}
        </p>
      )}
      <div className="sub-head"><span className="label">Leaderboard · {t.players} player{t.players === 1 ? '' : 's'}</span>
        {t.players > 0 && <ConfirmButton label="New leaderboard" confirm="Clear all points?" onConfirm={() => run('reset-scores')} />}</div>
      {t.fullLeaderboard.length
        ? <ol className="board">{t.fullLeaderboard.slice(0, 5).map((row, i) => <li key={row.name + i}><span className="rank">{i + 1}</span><span>{row.name}</span><span className="mono">{row.points}</span></li>)}</ol>
        : <p className="muted small">Faster right answers score more.</p>}
      <TriviaSettingsForm s={t.settings} />
    </div>
  );
}

/* ---------- fan cards ---------- */
function CardsPanel() {
  const c = useCards();
  const [name, setName] = useState('');
  if (!c) return <div className="empty sm"><span className="spin" />Connecting…</div>;
  const run = (path: string, body?: unknown) => gameApi(`games/cards/${path}`, 'POST', body).catch((e) => toast(e.message, 'bad'));
  const set = (patch: Record<string, number>) => gameApi('games/cards/settings', 'PUT', patch).catch((e) => toast(e.message, 'bad'));
  const cur = c.current?.card;
  return (
    <div className="game">
      <div className="machine-row">
        <div><strong>Card machine</strong><span className="muted small">{c.running ? "A viewer's first message prints their card." : 'Off: nobody gets a card.'}</span></div>
        <Switch on={c.running} onChange={(on) => run(on ? 'start' : 'stop')} label="Card machine" />
      </div>
      <OnAirWarning kind="cards" />
      <div className="printing">
        {cur ? (
          <div><span className="label">Printing #{cur.no}</span><strong>{cur.name}</strong>
            <span className="small" style={{ color: RARITY[cur.rarity].color }}>{RARITY[cur.rarity].label}</span><span className="muted small">{cur.title}</span></div>
        ) : <span className="muted small">{c.waiting ? 'Starting the next card…' : c.running ? 'Nobody waiting. New chatters get a card automatically.' : 'Turn the machine on to print cards.'}</span>}
      </div>
      <div className="sub-head"><span className="label">In line · {c.waiting}</span></div>
      {c.queue.length ? <ol className="queue">{c.queue.map((q, i) => <li key={q + i}>{q}</li>)}{c.waiting > c.queue.length && <li className="muted">+{c.waiting - c.queue.length} more</li>}</ol> : <p className="muted small">Lines of 5 or more print faster.</p>}
      <div className="sub-head"><span className="label">Best pulls · {c.count} printed for {c.viewers} viewer{c.viewers === 1 ? '' : 's'}</span>
        {c.count > 0 && <ConfirmButton label="New collection" confirm="Start numbering from #1?" onConfirm={() => run('reset')} />}</div>
      {c.best.length
        ? <ol className="board">{c.best.map((cd) => <li key={cd.no}><span className="rank">#{cd.no}</span><span>{cd.name}</span><span className="small" style={{ color: RARITY[cd.rarity].color }}>{RARITY[cd.rarity].label}</span></li>)}</ol>
        : <p className="muted small">No cards yet.</p>}
      <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; run('print', { name: name.trim() }); toast(`Queued a card for ${name.trim()}`); setName(''); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Print a card for…" maxLength={40} aria-label="Viewer name" disabled={!c.running} />
        <button className="btn sm" disabled={!name.trim() || !c.running}>Print</button>
      </form>
      <div className="opt-row"><span>“card” again after</span>
        <Seg size="sm" value={c.settings.cooldownMinutes} label="Cooldown" onChange={(v) => set({ cooldownMinutes: v })} options={[[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 h']]} /></div>
      <div className="opt-row"><span>Seconds per card</span>
        <Seg size="sm" value={c.settings.printSeconds} label="Seconds per card" onChange={(v) => set({ printSeconds: v })} options={[[5, '5'], [7, '7'], [10, '10']]} /></div>
    </div>
  );
}

const FIRST_PHASE: Record<string, string> = { idle: 'Not running', question: 'Voting', reveal: 'Showing the answer', leaderboard: 'Leaderboard' };
const ROUND_LENGTHS: [number, string][] = [[30, '30s'], [60, '1m'], [120, '2m'], [180, '3m'], [300, '5m'], [600, '10m']];

function FirstPanel() {
  const f = useFirst();
  useNow(500);
  if (!f) return <div className="empty sm"><span className="spin" />Connecting…</div>;
  const run = (p: string) => gameApi(`games/first/${p}`).catch((e) => toast(e.message, 'bad'));
  const set = (patch: Record<string, unknown>) => gameApi('games/first/settings', 'PUT', patch).catch((e) => toast(e.message, 'bad'));
  const running = f.phase !== 'idle';
  const left = Math.max(0, f.closesAt - serverNow());
  const mm = `${Math.floor(Math.ceil(left / 1000) / 60)}:${String(Math.ceil(left / 1000) % 60).padStart(2, '0')}`;
  const total = f.votes.a + f.votes.b;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const q = f.question;
  const packs = Object.entries(f.packs);
  const allPacks = !f.settings.packs.length;
  const togglePack = (id: string) => {
    const cur = allPacks ? packs.map(([k]) => k) : f.settings.packs;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    set({ packs: next.length === packs.length ? [] : next.length ? next : [] });
  };
  return (
    <div className="game">
      <div className="game-status">
        <span className={`chip ${running ? 'cue' : ''}`}>{running && <span className="dot pulse" />}{FIRST_PHASE[f.phase]}</span>
        {f.round > 0 && <span className="muted small">Round {f.round}</span>}
      </div>
      <OnAirWarning kind="first" />
      {q && running ? (
        <div className="q-card">
          <span className="muted small">{q.pack}</span>
          <ul className="q-opts">
            {(['a', 'b'] as const).map((k, i) => (
              <li key={k} className={q.first === k ? 'right' : ''}><i style={{ width: `${pct(f.votes[k])}%` }} /><b>{i + 1}</b>
                <span className="q-a">{q[k].emoji} {q[k].name}{q[k].when ? ` · ${q[k].when}` : ''}</span><span className="mono small">{f.votes[k]}</span></li>
            ))}
          </ul>
          <p className="muted small">{f.phase === 'question' ? `${mm} left · ${f.voters} voted` : f.result ? `${f.result.winnerCount} of ${f.result.a + f.result.b} got it right` : ''}</p>
        </div>
      ) : (
        <div className="empty sm"><Icon n="first" s={26} /><span>Two things, one question: which came first? Chat votes 1 or 2, then the answer with the dates, points and a leaderboard.</span></div>
      )}
      <div className="btn-row">
        {!running
          ? <button className="btn primary" onClick={() => run('start')}><Icon n="play" s={15} />Start Which Came First?</button>
          : <><button className="btn" onClick={() => run('next')}>{f.phase === 'question' ? 'Reveal now' : 'Next question'}</button><button className="btn ghost danger-t" onClick={() => run('stop')}>Stop</button></>}
      </div>
      <div className="opt-row"><span>Each question</span>
        <Seg size="sm" value={f.settings.roundSeconds} label="Round length" onChange={(v) => set({ roundSeconds: v })} options={ROUND_LENGTHS} /></div>
      <div className="opt-row"><span>Topics</span>
        <div className="chips-wrap">{packs.map(([id, name]) => <button key={id} className="chip toggle xs" aria-pressed={allPacks || f.settings.packs.includes(id)} onClick={() => togglePack(id)}>{name}</button>)}</div></div>
      <div className="sub-head"><span className="label">Leaderboard · {f.players} player{f.players === 1 ? '' : 's'}</span>
        {f.players > 0 && <ConfirmButton label="New leaderboard" confirm="Clear all points?" onConfirm={() => run('reset-scores')} />}</div>
      {f.leaderboard.length
        ? <ol className="board">{f.leaderboard.map((row, i) => <li key={row.name + i}><span className="rank">{i + 1}</span><span>{row.name}</span><span className="mono">{row.points}</span></li>)}</ol>
        : <p className="muted small">100 points for a right answer, more for streaks.</p>}
    </div>
  );
}

export type GameTab = 'trivia' | 'first' | 'cards';
export type LiveTab = 'chat' | GameTab;
type SideTab = 'sources' | 'chat' | 'games';

/** Which games are running right now, for the little dots on the tabs. */
function useGameActivity() {
  const t = useTrivia();
  const c = useCards();
  const f = useFirst();
  return {
    trivia: !!t && !['idle', 'finished'].includes(t.phase),
    first: !!f && f.phase !== 'idle',
    cards: !!c?.running,
    waiting: c?.waiting ?? 0,
  };
}

/** All three games behind one tab: pick one, run it. Shared by the desktop panel and the phone. */
export function GamesPanel() {
  const [game, setGame] = useLocal<GameTab>('vss.game', 'trivia');
  const on = useGameActivity();
  const dot = (live: boolean) => (live ? <span className="dot pulse" style={{ color: 'var(--cue)' }} /> : null);
  return (
    <>
      <div className="games-seg">
        <Seg size="full sm" value={game} label="Game" onChange={setGame} options={[
          ['trivia', <>Trivia{dot(on.trivia)}</>],
          ['first', <>Which first{dot(on.first)}</>],
          ['cards', <>Fan Cards{on.waiting ? <span className="count">{on.waiting}</span> : on.cards ? <span className="dot" style={{ color: 'var(--next)' }} /> : null}</>],
        ]} />
      </div>
      {game === 'trivia' ? <TriviaPanel /> : game === 'first' ? <FirstPanel /> : <CardsPanel />}
    </>
  );
}

/** The right side of the studio: Sources (layers and properties), Chat, and Games. */
export function LivePanel({ only, sources }: { only?: LiveTab; sources?: React.ReactNode }) {
  const [saved, setTab] = useLocal<SideTab | GameTab>('vss.liveTab', sources ? 'sources' : 'chat');
  // Older versions had one tab per game: those land on Games now.
  const norm: SideTab = saved === 'trivia' || saved === 'first' || saved === 'cards' ? 'games' : saved;
  const tab: SideTab = norm === 'sources' && !sources ? 'chat' : norm;
  const log = useChatLog();
  const on = useGameActivity();
  // Picking a layer on the stage opens its properties.
  const selected = useStore((s) => s.selectedLayerId);
  const hasSources = !!sources;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (selected && hasSources) setTab('sources'); }, [selected, hasSources]);
  if (only) return only === 'chat' ? <ChatPanel /> : only === 'trivia' ? <TriviaPanel /> : only === 'first' ? <FirstPanel /> : <CardsPanel />;
  const body = tab === 'sources' ? sources : tab === 'chat' ? <ChatPanel /> : <GamesPanel />;
  const anyGame = on.trivia || on.first || on.cards;
  const tabs: [SideTab, string, React.ReactNode][] = [
    ...(sources ? [['sources', 'Sources', null] as [SideTab, string, React.ReactNode]] : []),
    ['chat', 'Chat', log.length ? <span className="count">{log.length}</span> : null],
    ['games', 'Games', on.waiting ? <span className="count">{on.waiting}</span> : anyGame ? <span className="dot pulse" style={{ color: 'var(--cue)' }} /> : null],
  ];
  return (
    <div className="ctx-inner">
      <div className="tabs" role="tablist" aria-label="Sources and live tools">
        {tabs.map(([id, label, extra]) => <button key={id} role="tab" className="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}{extra}</button>)}
      </div>
      <div className="tab-body" role="tabpanel">{body}</div>
    </div>
  );
}
