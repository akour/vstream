import { useEffect, useState } from 'react';
import { RARITY } from '../cards';
import { gameApi, serverNow, useBoss, useCards, useFirst, useTrivia, type GameLang, type TriviaSettings, type TriviaState } from '../games';
import { BUSY_STATES, useOutputStatus } from '../output';
import { actions, getState, useStore } from '../store';
import type { Layer, Scene } from '../types';
import { Field, Icon, Seg, Switch, toast, useLocal, useNow, type IconName } from './kit';
import { addSource, layerKey, type SourceKey } from './Layers';

/*
 * The games: one list to pick from, one "now playing" bar, and one Start button
 * that also makes sure viewers can see the game. Trivia, Which Came First? and
 * Boss Raid all read chat answers, so only one of them runs at a time (the
 * backend stops the others). Fan Cards runs alongside any of them.
 */

export type GameId = 'boss' | 'trivia' | 'first' | 'cards';
interface GameDef { id: GameId; name: string; icon: IconName; blurb: string; how: string; start: string }
export const GAMES: GameDef[] = [
  { id: 'boss', name: 'Boss Raid', icon: 'boss', blurb: 'The whole chat fights a giant boss', how: 'Any message attacks', start: 'Start Boss Raid' },
  { id: 'trivia', name: 'Trivia', icon: 'trivia', blurb: 'Questions with a leaderboard', how: 'Answer A, B, C or D', start: 'Start trivia' },
  { id: 'first', name: 'Which Came First?', icon: 'first', blurb: 'Sharks or dinosaurs? Chat votes', how: 'Vote 1 or 2', start: 'Start Which Came First?' },
  { id: 'cards', name: 'Fan Cards', icon: 'cards', blurb: 'A trading card for every chatter', how: 'First message prints a card', start: 'Turn on the card machine' },
];
const gameDef = (id: GameId) => GAMES.find((g) => g.id === id)!;

/** A visible layer that shows this game. */
const showsGame = (id: GameId) => (l: Layer) => l.visible && layerKey(l) === (id as SourceKey);
const liveScene = (scenes: Scene[], liveId: string) => scenes.find((x) => x.id === liveId) ?? scenes[0];

/** What it takes for viewers to see a game: already on air, another scene to switch to, or a layer to add. */
function useStreamPlan(id: GameId) {
  const scenes = useStore((s) => s.project.scenes);
  const liveId = useStore((s) => s.project.liveSceneId);
  const live = liveScene(scenes, liveId);
  if (live.layers.some(showsGame(id))) return { onAir: true as const, live };
  const hidden = live.layers.some((l) => layerKey(l) === (id as SourceKey));
  const other = hidden ? undefined : scenes.find((sc) => sc.id !== live.id && sc.layers.some(showsGame(id)));
  return { onAir: false as const, live, other, hidden };
}

/**
 * Starts a game and makes sure viewers see it, and only it: in the scene that ends up on air,
 * the other chat games' layers are hidden (their "starting soon" teasers would sit under it),
 * and this game's layer is shown again, switched to, or added.
 */
export async function startGame(id: GameId) {
  const { project } = getState();
  let scene = liveScene(project.scenes, project.liveSceneId);
  const mine = (l: Layer) => layerKey(l) === (id as SourceKey);
  if (!scene.layers.some(showsGame(id))) {
    const hidden = scene.layers.find(mine);
    const other = project.scenes.find((sc) => sc.id !== scene.id && sc.layers.some(showsGame(id)));
    if (hidden) actions.updateLayer(hidden.id, { visible: true });
    else if (other) { actions.putOnAir(other.id); toast(`Switched to “${other.name}”`); scene = other; }
    else { addSource(id, scene.id, { select: false }); toast(`Added ${gameDef(id).name} to “${scene.name}”`); }
  }
  if (id !== 'cards') {
    const rivals = GAMES.filter((g) => g.id !== id && g.id !== 'cards').map((g) => g.id as SourceKey);
    for (const l of scene.layers) if (l.visible && rivals.includes(layerKey(l))) actions.updateLayer(l.id, { visible: false });
  }
  try {
    const r = await gameApi(`games/${id}/start`);
    if (r.stopped?.length) toast(`Stopped ${r.stopped.join(' and ')}: one chat game at a time`);
  } catch (e) { toast((e as Error).message, 'bad'); }
}

function StartButton({ id }: { id: GameId }) {
  const plan = useStreamPlan(id);
  const def = gameDef(id);
  const extra = plan.onAir || plan.hidden ? '' : plan.other ? ` · switch to “${plan.other.name}”` : ` · add to “${plan.live.name}”`;
  return <button className="btn primary" onClick={() => startGame(id)}><Icon n="play" s={15} />{def.start}{extra}</button>;
}

/** The game runs, but its layer isn't on air: say so and offer the fix. */
function OnAirWarning({ id }: { id: GameId }) {
  const plan = useStreamPlan(id);
  const on = useGameActivity()[id];
  if (plan.onAir || !on) return null;
  const name = gameDef(id).name;
  return (
    <div className="note warn"><Icon n="warn" s={16} />
      <div><strong>{name} isn't showing in “{plan.live.name}”.</strong> Viewers can still play, but they can't see it.{' '}
        {plan.hidden ? <button className="link" onClick={() => { const l = plan.live.layers.find((x) => layerKey(x) === (id as SourceKey)); if (l) actions.updateLayer(l.id, { visible: true }); }}>Show its layer</button>
          : plan.other ? <button className="link" onClick={() => actions.putOnAir(plan.other!.id)}>Switch to “{plan.other.name}”</button>
          : <button className="link" onClick={() => { addSource(id, plan.live.id, { select: false }); toast(`Added ${name} to “${plan.live.name}”`); }}>Add it to this scene</button>}
      </div>
    </div>
  );
}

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

const PHASE: Record<TriviaState['phase'], string> = {
  idle: 'Not running', loading: 'Loading a question…', question: 'Question open', checking: 'Waiting for late answers', waiting: 'Waiting for a first answer',
  reveal: 'Showing the answer', leaderboard: 'Showing the leaderboard', finished: 'Game over',
};

function TriviaSettingsForm({ s }: { s: TriviaSettings }) {
  const [cats, setCats] = useState<{ id: number; name: string }[]>([]);
  const [lang] = useGameLang();
  useEffect(() => { gameApi('games/trivia/categories', 'GET').then(setCats).catch(() => {}); }, [lang]); // each language has its own list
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
        <p className="field-h">{lang === 'ar' ? 'Arabic questions come from vStream\'s own question bank.' : 'Questions come from the Open Trivia Database.'}</p>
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
      <OnAirWarning id="trivia" />
      {t.question && running ? (
        <div className="q-card">
          <span className="muted small">{t.question.category}</span>
          <p className="q-text">{t.question.text}</p>
          {t.phase === 'question' && <div className="q-timer"><i style={{ width: `${Math.min(100, (left / total) * 100)}%` }} /></div>}
          <ul className="q-opts">
            {t.question.answers.map((a, i) => {
              const right = t.result && i === t.result.correct;
              const pct = counts && sum ? (counts[i] / sum) * 100 : 0;
              return <li key={i} className={right ? 'right' : ''}><i style={{ width: `${pct}%` }} /><b>{t.lang === 'ar' ? ['أ', 'ب', 'ج', 'د'][i] : 'ABCD'[i]}</b><span className="q-a">{a}</span>{counts && <span className="mono small">{counts[i]}</span>}</li>;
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
          ? <StartButton id="trivia" />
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
        <Switch on={c.running} onChange={(on) => (on ? startGame('cards') : run('stop'))} label="Card machine" />
      </div>
      <OnAirWarning id="cards" />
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
      <OnAirWarning id="first" />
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
          ? <StartButton id="first" />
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

/* ---------- boss raid ---------- */
const BOSS_PHASE: Record<string, string> = { idle: 'Not running', intro: 'A boss appears…', fight: 'Fighting', overtime: 'Last hits landing', defeated: 'Defeated!', escaped: 'It got away', leaderboard: 'Leaderboard' };
const FIGHT_LENGTHS: [number, string][] = [[60, '1m'], [90, '1½m'], [120, '2m'], [180, '3m'], [300, '5m']];

function BossPanel() {
  const b = useBoss();
  useNow(500);
  if (!b) return <div className="empty sm"><span className="spin" />Connecting…</div>;
  const run = (p: string) => gameApi(`games/boss/${p}`).catch((e) => toast(e.message, 'bad'));
  const set = (patch: Record<string, unknown>) => gameApi('games/boss/settings', 'PUT', patch).catch((e) => toast(e.message, 'bad'));
  const running = b.phase !== 'idle';
  const fighting = b.phase === 'fight' || b.phase === 'overtime';
  const left = Math.max(0, Math.ceil((b.endsAt - serverNow()) / 1000));
  const pct = b.maxHp ? Math.round((b.hp / b.maxHp) * 100) : 0;
  return (
    <div className="game">
      <div className="game-status">
        <span className={`chip ${running ? 'cue' : ''}`}>{running && <span className="dot pulse" />}{BOSS_PHASE[b.phase]}</span>
        {running && <span className="muted small">Level {b.level}</span>}
      </div>
      <OnAirWarning id="boss" />
      {b.boss && running ? (
        <div className="q-card boss-card">
          <div className="boss-row"><span className="boss-emoji" aria-hidden="true">{b.boss.emoji}</span>
            <div><strong>{b.boss.name}</strong><span className="muted small">{b.hp.toLocaleString()} / {b.maxHp.toLocaleString()} HP · weak spot <b>{b.weak}</b></span></div></div>
          <div className="hp-bar" aria-label={`${pct}% health left`}><i style={{ width: `${pct}%`, background: pct > 66 ? 'var(--next)' : pct > 33 ? 'var(--warn)' : 'var(--tally)' }} /></div>
          <p className="muted small">
            {fighting ? `${b.phase === 'overtime' ? 'Time! Late hits still count' : `${left}s left`} · ${b.fighters} fighting` : b.result ? `${b.result.fighters} fought · ${b.result.won ? `last hit: ${b.result.lastHit?.name}` : 'it escaped'}` : 'Get ready…'}
            {b.top[0] && fighting ? ` · top: ${b.top[0].name} (${b.top[0].dmg})` : ''}
          </p>
        </div>
      ) : (
        <div className="empty sm"><Icon n="boss" s={26} /><span>A boss appears and the whole chat fights it: every message is an attack, the weak spot word hits 3× harder. Beat it before the clock runs out.</span></div>
      )}
      <div className="btn-row">
        {!running
          ? <StartButton id="boss" />
          : <><button className="btn" onClick={() => run('next')}>{b.phase === 'intro' ? 'Fight now' : fighting ? 'End this fight' : 'Next boss'}</button><button className="btn ghost danger-t" onClick={() => run('stop')}>Stop</button></>}
      </div>
      <div className="opt-row"><span>Each fight</span>
        <Seg size="sm" value={b.settings.fightSeconds} label="Fight length" onChange={(v) => set({ fightSeconds: v })} options={FIGHT_LENGTHS} /></div>
      <div className="opt-row"><span>Boss strength</span>
        <Seg size="sm" value={b.settings.difficulty} label="Boss strength" onChange={(v) => set({ difficulty: v })} options={[['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']]} /></div>
      <p className="field-h">Health grows with every fighter who joins, so small and big chats both get a real fight.{b.recentChatters ? ` ${b.recentChatters} chatted in the last 5 minutes.` : ''}</p>
      <div className="sub-head"><span className="label">Leaderboard · {b.players} player{b.players === 1 ? '' : 's'}</span>
        {b.players > 0 && <ConfirmButton label="New leaderboard" confirm="Clear all points?" onConfirm={() => run('reset-scores')} />}</div>
      {b.leaderboard.length
        ? <ol className="board">{b.leaderboard.map((row, i) => <li key={row.name + i}><span className="rank">{i + 1}</span><span>{row.name}</span><span className="mono">{row.points}</span></li>)}</ol>
        : <p className="muted small">Damage dealt becomes points when the boss goes down; bonus for the last hit and the top hitter.</p>}
    </div>
  );
}

/* ---------- language ---------- */

/** The games' language: what viewers see on stream and what the games understand in chat. */
export function useGameLang() {
  const lang: GameLang = useTrivia()?.lang ?? 'en';
  const set = (l: GameLang) => {
    if (l === lang) return;
    gameApi('games/language', 'PUT', { lang: l })
      .then(() => toast(l === 'ar' ? 'Games are now in Arabic' : 'Games are now in English'))
      .catch((e) => toast(e.message, 'bad'));
  };
  return [lang, set] as const;
}
export function GameLanguage({ hint = true }: { hint?: boolean }) {
  const [lang, set] = useGameLang();
  return (
    <div className="opt-row">
      <span title="What viewers see on stream (questions, bosses, cards, the host bot) and what the games understand in chat">Game language{hint && <span className="muted small"> · for viewers</span>}</span>
      <Seg size="sm" value={lang} label="Game language" onChange={set} options={[['en', 'English'], ['ar', 'العربية']]} />
    </div>
  );
}

/* ---------- the list ---------- */

/** Which games are running right now, with a one-line status each. */
export function useGameActivity() {
  const t = useTrivia();
  const c = useCards();
  const f = useFirst();
  const b = useBoss();
  const trivia = !!t && !['idle', 'finished'].includes(t.phase);
  const first = !!f && f.phase !== 'idle';
  const boss = !!b && b.phase !== 'idle';
  const cards = !!c?.running;
  const status: Record<GameId, string> = {
    trivia: trivia && t ? `${PHASE[t.phase]} · round ${t.round}${t.rounds ? ` of ${t.rounds}` : ''}` : '',
    first: first && f ? `${FIRST_PHASE[f.phase]} · round ${f.round} · ${f.voters} voted` : '',
    boss: boss && b ? `${BOSS_PHASE[b.phase]} · level ${b.level}${b.boss && (b.phase === 'fight' || b.phase === 'overtime') ? ` · ${b.maxHp ? Math.round((b.hp / b.maxHp) * 100) : 0}% HP` : ''}` : '',
    cards: cards && c ? (c.waiting ? `${c.waiting} in line` : 'Waiting for new chatters') : '',
  };
  return { trivia, first, boss, cards, waiting: c?.waiting ?? 0, any: trivia || first || boss || cards, status };
}

const PANELS: Record<GameId, () => React.ReactElement> = { boss: BossPanel, trivia: TriviaPanel, first: FirstPanel, cards: CardsPanel };

/** One running game: what it's doing, whether viewers see it, and the quick controls. */
function NowPlaying({ id, onOpen }: { id: GameId; onOpen: () => void }) {
  const on = useGameActivity();
  const plan = useStreamPlan(id);
  const def = gameDef(id);
  const round = id !== 'cards';
  return (
    <div className="now-playing">
      <button className="np-main" onClick={onOpen} aria-label={`Open ${def.name}`}>
        <span className="game-ico on"><Icon n={def.icon} s={18} /></span>
        <span className="np-text"><strong>{def.name}</strong><span className="muted small">{on.status[id]}</span></span>
        {plan.onAir ? <span className="chip tally xs">On stream</span> : <span className="chip warn xs" title="Viewers can play but can't see it">Not on stream</span>}
      </button>
      <div className="np-acts">
        {round && <button className="btn sm" onClick={() => gameApi(`games/${id}/next`).catch((e) => toast(e.message, 'bad'))}>Skip</button>}
        <button className="btn sm ghost danger-t" onClick={() => gameApi(`games/${id}/stop`).catch((e) => toast(e.message, 'bad'))}>{round ? 'Stop' : 'Turn off'}</button>
      </div>
    </div>
  );
}

/**
 * Test viewers: simulated chatters for rehearsing. Offered when nobody real is watching
 * (not streaming, or a test recording); while live for real they'd mix into real leaderboards,
 * so the switch only shows then if they're still on (to turn them off).
 */
export function useTestViewers() {
  const t = useTrivia();
  const out = useOutputStatus();
  const n = t?.testPlayers ?? 0;
  const realLive = BUSY_STATES.includes(out.state) && out.destination !== 'file';
  const set = (count: number) => gameApi('games/test-players', 'PUT', { count }).then(() => toast(count ? `${count} test viewers are playing` : 'Test viewers left')).catch((e) => toast(e.message, 'bad'));
  return { on: n > 0, show: !realLive || n > 0, set };
}
function TestViewers() {
  const tv = useTestViewers();
  if (!tv.show) return null;
  return <div className="opt-row"><span>Test viewers<span className="muted small"> · rehearse any game without an audience</span></span><Switch on={tv.on} onChange={(on) => tv.set(on ? 8 : 0)} label="Test viewers" /></div>;
}

/** The Games tab: running games on top, then every game. Tap one to run and set it up. */
export function GamesPanel() {
  const [open, setOpen] = useLocal<GameId | ''>('vss.game', '');
  const on = useGameActivity();
  // Older versions saved a game here and always showed it: a valid one still opens.
  const current = GAMES.some((g) => g.id === open) ? (open as GameId) : '';
  if (current) {
    const def = gameDef(current);
    const Panel = PANELS[current];
    return (
      <div className="game-detail">
        <div className="game-nav">
          <button className="link back" onClick={() => setOpen('')}><Icon n="back" s={16} />All games</button>
          <span className="game-title"><Icon n={def.icon} s={16} />{def.name}</span>
        </div>
        <Panel />
      </div>
    );
  }
  const running = GAMES.filter((g) => on[g.id]);
  return (
    <div className="games-hub">
      <GameLanguage />
      {running.length > 0 && (
        <>
          <div className="sub-head"><span className="label">Now playing</span></div>
          {running.map((g) => <NowPlaying key={g.id} id={g.id} onOpen={() => setOpen(g.id)} />)}
        </>
      )}
      <div className="sub-head"><span className="label">Games</span></div>
      <ul className="game-list">
        {GAMES.map((g) => (
          <li key={g.id}>
            <button className="game-item" onClick={() => setOpen(g.id)}>
              <span className={`game-ico${on[g.id] ? ' on' : ''}`}><Icon n={g.icon} s={18} /></span>
              <span className="gi-text"><strong>{g.name}</strong><span className="muted small">{g.blurb}</span><span className="gi-how">{g.how}</span></span>
              {on[g.id] ? <span className="chip cue xs"><span className="dot pulse" />On</span> : <Icon n="chevron" s={16} />}
            </button>
          </li>
        ))}
      </ul>
      <p className="field-h">One chat game runs at a time: starting another stops it. Fan Cards runs alongside any of them.</p>
      <TestViewers />
    </div>
  );
}
