import { useEffect, useState } from 'react';
import { gameApi, serverNow, useCards, useChatLog, usePaint, useTrivia, useYoutube, type TriviaSettings } from '../games';
import { RARITY } from '../cards';
import { CARD_MACHINE } from './Panels';
import type { PaintSettings } from '../paint';
import { actions, findScene, useStore } from '../store';
import { CANVAS_W } from '../types';

const PHASE: Record<string, string> = {
  idle: 'Not running', loading: 'Loading question…', question: 'Question open', checking: 'Waiting for delayed answers', waiting: 'Waiting for a first answer',
  reveal: 'Showing answer', leaderboard: 'Showing leaderboard', finished: 'Game over',
};

function useTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [on]);
}

function Settings({ s }: { s: TriviaSettings }) {
  const [cats, setCats] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { gameApi('games/trivia/categories', 'GET').then(setCats).catch(() => {}); }, []);
  const set = (patch: Partial<TriviaSettings>) => gameApi('games/trivia/settings', 'PUT', patch).catch(() => {});
  const num = (key: keyof TriviaSettings, label: string, min: number, max: number, hint?: string) => (
    <label className="field" title={hint}>
      <span>{label}</span>
      <input type="number" min={min} max={max} defaultValue={s[key] as number} key={`${key}-${s[key]}`}
        onBlur={(e) => +e.target.value !== s[key] && set({ [key]: +e.target.value })} />
    </label>
  );
  return (
    <details className="game-settings">
      <summary>Settings</summary>
      <div className="grid2">
        {num('questionSeconds', 'Answer time (s)', 5, 120)}
        {num('delaySeconds', 'Stream delay (s)', 0, 60, 'How far behind real time viewers see the stream. Answers sent within this extra time still count.')}
        {num('rounds', 'Rounds (0 = endless)', 0, 500)}
        {num('revealSeconds', 'Show answer (s)', 2, 60)}
        {num('leaderboardSeconds', 'Leaderboard (s)', 0, 60)}
        {num('lastCallSeconds', 'Last call (s)', 3, 60, 'When a question is held for a first answer: how long everyone else gets after it arrives.')}
        <label className="field"><span>Difficulty</span>
          <select value={s.difficulty} onChange={(e) => set({ difficulty: e.target.value as TriviaSettings['difficulty'] })}>
            <option value="">Any</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
          </select>
        </label>
      </div>
      <label className="field"><span>Category</span>
        <select value={s.category} onChange={(e) => set({ category: +e.target.value })}>
          <option value={0}>Any category</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="check" title="Good for small chats: no skipping through questions nobody answered.">
        <input type="checkbox" checked={s.waitForAnswer} onChange={(e) => set({ waitForAnswer: e.target.checked })} />
        <span>Hold each question until someone answers</span>
      </label>
      <p className="hint">Stream delay: YouTube ultra-low latency ≈ 2–5 s, low ≈ 5–10 s, normal ≈ 15–30 s. Questions: Open Trivia Database.</p>
    </details>
  );
}

function TestChat({ testPlayers }: { testPlayers: number }) {
  const [name, setName] = useState('You');
  const [text, setText] = useState('');
  const log = useChatLog();
  const send = () => {
    if (!text.trim()) return;
    gameApi('chat/test', 'POST', { author: name, text }).catch(() => {});
    setText('');
  };
  return (
    <details className="game-settings">
      <summary>Chat {log.length ? `· ${log.length}` : ''}</summary>
      <ul className="chat-log">
        {log.slice(-8).map((m) => (
          <li key={m.id}><b>{m.author}</b> {m.text}{m.source === 'test' && <span className="mix-tag"> test</span>}</li>
        ))}
        {!log.length && <li className="hint">No chat yet.</li>}
      </ul>
      <div className="btn-row">
        <input style={{ flex: '0 0 70px' }} value={name} onChange={(e) => setName(e.target.value)} title="Test chat name" />
        <input value={text} placeholder="Test message, e.g. B" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} />
      </div>
      <label className="field"><span>Test players (simulated viewers who play)</span>
        <input type="number" min={0} max={200} defaultValue={testPlayers} key={testPlayers}
          onBlur={(e) => gameApi('games/test-players', 'PUT', { count: +e.target.value }).catch(() => {})} />
      </label>
    </details>
  );
}

/** Why chat messages didn't score this/last round — late answers mean the stream delay is set too low. */
function RoundReport({ t }: { t: NonNullable<ReturnType<typeof useTrivia>> }) {
  const open = t.phase === 'question' || t.phase === 'checking' || t.phase === 'waiting';
  const r = open ? t.rejected : t.lastRejected;
  if (!r) return null;
  const late = r.late;
  return (
    <div className={late ? 'warn' : 'hint'}>
      {open ? 'This round' : `Round ${t.lastRejected!.round}`}: {open ? t.answered : t.result?.total ?? 0} answers
      {late > 0 && ` · ${late} too late`}{r.notAnswer > 0 && ` · ${r.notAnswer} chat messages weren't answers`}
      {late > 0 && <div>Viewers see the stream later than the delay allows. Raise “Stream delay” in Settings (try +5 s).</div>}
    </div>
  );
}

const CHAT_STATE: Record<string, string> = { off: '', connecting: 'Connecting to chat…', live: 'Reading YouTube chat', reconnecting: 'Reconnecting to chat…', ended: 'Chat ended', error: 'Chat error' };

/** Chat follows the YouTube broadcast started in the Stream panel; nothing to set up here. */
function ChatSource() {
  const yt = useYoutube();
  const c = yt?.chat;
  const [err, setErr] = useState('');
  const connect = () => gameApi('youtube/chat/start', 'POST', {}).then(() => setErr('')).catch((e) => setErr(e.message));
  if (c && c.state !== 'off') {
    return (
      <div className={`yt-state s-${c.state}`}>
        {CHAT_STATE[c.state]}{c.state === 'live' && ` · ${c.messages} msgs`}
        {c.error && c.state !== 'live' && <div className="warn">{c.error}</div>}
      </div>
    );
  }
  return (
    <>
      <p className="hint">YouTube chat connects automatically when you go live with the YouTube destination (Stream panel). Use test chat to rehearse.</p>
      {yt?.connected && <button onClick={connect} title="For a live you started elsewhere (e.g. YouTube Studio) or after the connection dropped">Connect to my live chat</button>}
      {err && <p className="warn">{err}</p>}
    </>
  );
}

const GAME_KEY = 'vss.game';

/** Games panel: pick a game; chat source and test chat are shared. */
export function GamesPanel() {
  type Game = 'trivia' | 'paint' | 'cards';
  const [game, setGame] = useState<Game>(() => {
    try { const g = localStorage.getItem(GAME_KEY); return g === 'paint' || g === 'cards' ? g : 'trivia'; } catch { return 'trivia'; }
  });
  const pick = (g: Game) => {
    setGame(g);
    try { localStorage.setItem(GAME_KEY, g); } catch { /* per-viewer convenience only */ }
  };
  const t = useTrivia();
  const p = usePaint();
  const c = useCards();
  return (
    <section className="panel">
      <header className="panel-head"><h2>Games</h2></header>
      <div className="form">
        <div className="seg">
          <button className={game === 'trivia' ? 'on' : ''} onClick={() => pick('trivia')}>Trivia{t && !['idle', 'finished'].includes(t.phase) ? ' ●' : ''}</button>
          <button className={game === 'cards' ? 'on' : ''} onClick={() => pick('cards')}>Fan Cards{c?.running ? ' ●' : ''}</button>
          <button className={game === 'paint' ? 'on' : ''} onClick={() => pick('paint')}>Paint Clash{p && p.phase !== 'idle' ? ' ●' : ''}</button>
        </div>
        {game === 'trivia' ? <TriviaGame /> : game === 'cards' ? <CardsGame /> : <PaintGame />}
        <ChatSource />
        <TestChat testPlayers={t?.testPlayers ?? 0} />
      </div>
    </section>
  );
}

function CardsGame() {
  const c = useCards();
  const project = useStore((s) => s.project);
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  const run = (path: string, body?: unknown) => gameApi(`games/cards/${path}`, 'POST', body).then(() => setErr('')).catch((e) => setErr(e.message));
  const set = (patch: Record<string, number>) => gameApi('games/cards/settings', 'PUT', patch).catch(() => {});
  const live = findScene(project, project.liveSceneId);
  const isCards = (l: { type: string; game?: string }) => l.type === 'game' && l.game === 'cards';
  const hasLayer = project.scenes.some((sc) => sc.layers.some(isCards));
  const onAir = live.layers.some((l) => isCards(l) && l.visible);
  if (!c) return <p className="empty">Connecting…</p>;
  return (
    <>
      <div className="hint">Fan Cards · <b>{c.running ? 'Machine on' : 'Off'}</b> · {c.count} printed for {c.viewers} viewer{c.viewers === 1 ? '' : 's'}</div>
      {!hasLayer ? (
        <button onClick={() => actions.addLayer('game', CARD_MACHINE)}>＋ Add the card machine to scene</button>
      ) : !onAir && <p className="warn">The Fan Cards layer isn't visible in the live scene.</p>}
      <p className="hint">Each viewer's first message prints their card. Typing “card” prints another, once every {c.settings.cooldownMinutes} min.</p>
      {c.current && (
        <div className="game-now">
          <div className="hint">Printing #{c.current.card.no}: <b>{c.current.card.name}</b> · <span style={{ color: RARITY[c.current.card.rarity].color }}>{RARITY[c.current.card.rarity].label}</span>{c.waiting ? ` · ${c.waiting} waiting` : ''}</div>
        </div>
      )}
      <div className="btn-row">
        {!c.running
          ? <button className="go" onClick={() => run('start')}>▶ Turn the machine on</button>
          : <button className="danger" onClick={() => run('stop')}>Turn off</button>}
      </div>
      {c.running && (
        <div className="btn-row">
          <input placeholder="Print a card for… (e.g. your name)" value={name} onChange={(e) => setName(e.target.value)} />
          <button disabled={!name.trim()} onClick={() => { run('print', { name: name.trim() }); setName(''); }}>Print</button>
        </div>
      )}
      {err && <p className="warn">{err}</p>}
      <div className="lb-mini">
        <div className="hint">Best pulls this stream</div>
        {c.best.map((card) => (
          <div key={card.no} className="lb-row"><span>#{card.no} {card.name}</span><span style={{ color: RARITY[card.rarity].color }}>{RARITY[card.rarity].label}</span></div>
        ))}
        {!c.best.length && <div className="hint">No cards yet.</div>}
        {c.count > 0 && (
          <button className="link" onClick={() => confirm('Start a new collection? Everyone can get a fresh first card and numbering starts at #1.') && run('reset')}>New collection (new stream)</button>
        )}
      </div>
      <details className="game-settings">
        <summary>Settings</summary>
        <div className="grid2">
          <label className="field"><span>“card” cooldown (min)</span>
            <input type="number" min={0} max={600} defaultValue={c.settings.cooldownMinutes} key={`cd-${c.settings.cooldownMinutes}`}
              onBlur={(e) => +e.target.value !== c.settings.cooldownMinutes && set({ cooldownMinutes: +e.target.value })} />
          </label>
          <label className="field"><span>Seconds per card</span>
            <input type="number" min={4} max={30} defaultValue={c.settings.printSeconds} key={`ps-${c.settings.printSeconds}`}
              onBlur={(e) => +e.target.value !== c.settings.printSeconds && set({ printSeconds: +e.target.value })} />
          </label>
        </div>
      </details>
    </>
  );
}

const PAINT_PHASE: Record<string, string> = { idle: 'Not running', playing: 'Round on', results: 'Showing winner' };

function PaintSettingsForm({ s }: { s: PaintSettings }) {
  const set = (patch: Partial<PaintSettings>) => gameApi('games/paint/settings', 'PUT', patch).catch(() => {});
  const num = (key: keyof PaintSettings, label: string, min: number, max: number, hint?: string) => (
    <label className="field" title={hint}>
      <span>{label}</span>
      <input type="number" min={min} max={max} defaultValue={s[key] as number} key={`${key}-${s[key]}`}
        onBlur={(e) => +e.target.value !== s[key] && set({ [key]: +e.target.value })} />
    </label>
  );
  return (
    <details className="game-settings">
      <summary>Settings</summary>
      <div className="grid2">
        {num('roundSeconds', 'Round (s)', 20, 600)}
        {num('resultsSeconds', 'Winner screen (s)', 3, 60)}
        {num('bots', 'Bots (fill up to)', 0, 20, 'Computer balls that keep the arena busy; one leaves for every viewer who joins.')}
        {num('boostCooldownSeconds', 'Boost cooldown (s)', 0, 30, 'How often one viewer can boost by chatting.')}
      </div>
      <label className="check">
        <input type="checkbox" checked={s.autoNext} onChange={(e) => set({ autoNext: e.target.checked })} />
        <span>Start the next round by itself</span>
      </label>
    </details>
  );
}

function PaintGame() {
  const p = usePaint();
  const project = useStore((s) => s.project);
  useTick(!!p && p.phase !== 'idle');
  const [err, setErr] = useState('');
  const run = (path: string) => gameApi(`games/paint/${path}`).then(() => setErr('')).catch((e) => setErr(e.message));
  const live = findScene(project, project.liveSceneId);
  const hasLayer = project.scenes.some((sc) => sc.layers.some((l) => l.type === 'game' && l.game === 'paint'));
  const onAir = live.layers.some((l) => l.type === 'game' && l.game === 'paint' && l.visible);
  if (!p) return <p className="empty">Connecting…</p>;
  const left = Math.max(0, Math.ceil((p.endsAt - serverNow()) / 1000));
  return (
    <>
      <div className="hint">Paint Clash · <b>{PAINT_PHASE[p.phase]}</b>{p.phase !== 'idle' && ` · round ${p.round}`}</div>
      {!hasLayer ? (
        <button onClick={() => actions.addLayer('game')}>＋ Add Paint Clash to scene</button>
      ) : !onAir && <p className="warn">The Paint Clash layer isn't visible in the live scene.</p>}
      {p.phase !== 'idle' && (
        <div className="game-now">
          <div className="hint">
            {p.phase === 'playing' ? `${left}s left` : `next round in ${left}s`} · {p.humans} viewer{p.humans === 1 ? '' : 's'} playing
          </div>
          {(p.phase === 'playing' ? p.ranking : p.result?.ranking ?? []).slice(0, 3).map((r, i) => (
            <div key={r.slot} className="lb-row"><span>{i + 1}. {r.emoji} {r.name}{r.bot ? ' (bot)' : ''}</span><span>{r.pct}%</span></div>
          ))}
        </div>
      )}
      <div className="btn-row">
        {p.phase === 'idle'
          ? <button className="go" onClick={() => run('start')}>▶ Start Paint Clash</button>
          : <>
              <button onClick={() => run('next')}>{p.phase === 'playing' ? 'End round now' : 'Next round'}</button>
              <button className="danger" onClick={() => run('stop')}>Stop</button>
            </>}
      </div>
      {err && <p className="warn">{err}</p>}
      <div className="lb-mini">
        <div className="hint">Leaderboard · wins this stream</div>
        {p.fullLeaderboard.slice(0, 5).map((r, i) => (
          <div key={r.name + i} className="lb-row"><span>{i + 1}. {r.emoji} {r.name}</span><span>{r.wins} 👑 · {Math.round(r.paint)}%</span></div>
        ))}
        {!p.fullLeaderboard.length && <div className="hint">No rounds played yet.</div>}
        {p.fullLeaderboard.length > 0 && (
          <button className="link" onClick={() => confirm('Start a new Paint Clash leaderboard? All wins are cleared.') && run('reset-scores')}>New leaderboard</button>
        )}
      </div>
      <PaintSettingsForm s={p.settings} />
    </>
  );
}

function TriviaGame() {
  const t = useTrivia();
  const project = useStore((s) => s.project);
  useTick(!!t && (t.phase === 'question' || t.phase === 'checking'));
  const live = findScene(project, project.liveSceneId);
  const hasOverlay = project.scenes.some((sc) => sc.layers.some((l) => l.type === 'plugin' && l.pluginId === 'trivia'));
  const overlayOnAir = live.layers.some((l) => l.type === 'plugin' && l.pluginId === 'trivia' && l.visible);
  const [err, setErr] = useState('');
  const run = (p: string) => gameApi(`games/trivia/${p}`).then(() => setErr('')).catch((e) => setErr(e.message));

  function addOverlay() {
    const l = actions.addLayer('plugin');
    actions.updateLayer(l.id, { pluginId: 'trivia', name: 'Trivia', params: { accent: '#6d8bff', idle: 'teaser' }, w: 1000, h: 1180, x: Math.round((CANVAS_W - 1000) / 2), y: 320, transparent: true });
  }

  if (!t) return <p className="empty">Connecting…</p>;
  const running = !['idle', 'finished'].includes(t.phase);
  const left = Math.max(0, Math.ceil((t.closesAt - serverNow()) / 1000));

  return (
    <>
      <div className="hint">Trivia · <b>{PHASE[t.phase]}</b></div>
        {!hasOverlay ? (
          <button onClick={addOverlay}>＋ Add trivia overlay to scene</button>
        ) : !overlayOnAir && <p className="warn">The trivia overlay isn't visible in the live scene.</p>}

        {t.question && running && (
          <div className="game-now">
            <div className="hint">Round {t.round}{t.rounds ? `/${t.rounds}` : ''} · {t.question.category}</div>
            <div className="game-q">{t.question.text}</div>
            <div className="hint">
              {t.phase === 'question' && `${left}s left${t.lastCall ? ' (last call)' : ''} · `}{t.phase === 'waiting' && 'No answers yet, holding the question · '}{t.answered} answered
              {t.result && ` · ${t.result.correctCount}/${t.result.total} correct`}
            </div>
          </div>
        )}

        <div className="btn-row">
          {!running
            ? <button className="go" onClick={() => run('start')}>▶ Start trivia</button>
            : <>
                <button onClick={() => run('next')} title="Reveal now / skip to the next question">{['question', 'checking', 'waiting'].includes(t.phase) ? 'Reveal now' : 'Next question'}</button>
                <button className="danger" onClick={() => run('stop')}>Stop</button>
              </>}
        </div>
        {(err || t.error) && <p className="warn">{err || t.error}</p>}
        <RoundReport t={t} />

        <div className="lb-mini">
          <div className="hint">Leaderboard · {t.players} player{t.players === 1 ? '' : 's'} this stream</div>
          {t.fullLeaderboard.slice(0, 5).map((r, i) => (
            <div key={r.name + i} className="lb-row"><span>{i + 1}. {r.name}</span><span>{r.points}</span></div>
          ))}
          {t.players > 0 && (
            <button className="link" onClick={() => confirm('Start a new leaderboard for this stream? All points are cleared.') && run('reset-scores')}>
              New leaderboard
            </button>
          )}
        </div>

        <Settings s={t.settings} />
    </>
  );
}
