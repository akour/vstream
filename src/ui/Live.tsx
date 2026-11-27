import { useEffect, useRef, useState } from 'react';
import { gameApi, useBot, useChatLog, useTrivia, useYoutube, type ChatMsg } from '../games';
import { BUSY_STATES, useOutputStatus } from '../output';
import { useStore } from '../store';
import { Avatar, Icon, RoleBadge, Switch, toast, useLocal } from './kit';
import { GamesPanel, useGameActivity } from './Games';
import { TiktokChat } from './Tiktok';
import { FacebookChat } from './Facebook';

/* ---------- chat ---------- */
const CHAT_STATE: Record<string, string> = { connecting: 'Connecting to chat…', live: 'Reading your YouTube chat', reconnecting: 'Reconnecting to chat…', ended: 'Chat ended', error: 'Chat problem' };

/** The host bot: one clearly named helper in the live chat. */
function HostBot() {
  const bot = useBot();
  if (!bot) return null;
  const on = bot.settings.enabled;
  const posting = bot.postsTo;
  const set = (enabled: boolean) => gameApi('bot', 'PUT', { enabled }).then(() => toast(enabled ? 'Host bot on' : 'Host bot off')).catch((e) => toast(e.message, 'bad'));
  return (
    <div className="host-bot">
      <label className="testers"><span>Host bot</span><Switch on={on} onChange={set} label="Host bot" /></label>
      <span className="muted small">{!on ? 'Announces games and winners, answers !games, and gives a tip when chat goes quiet.' : posting === 'facebook' ? 'Comments on your Facebook live video as your Page, marked 🤖.' : posting ? 'Posts in your YouTube chat as your channel, marked 🤖.' : 'Preview: its lines show only here until your YouTube or Facebook chat is connected.'}</span>
    </div>
  );
}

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
      <TiktokChat compact />
      <FacebookChat compact />
      {!busy && (
        <label className="testers"><span>Test viewers</span><Switch on={testers > 0} onChange={(on) => setTesters(on ? 8 : 0)} label="Test viewers" /></label>
      )}
      {c?.error && c.state !== 'live' && <span className="field-err">{c.error}</span>}
      <HostBot />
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
          <div className="empty"><Icon n="chat" s={28} /><strong>No messages yet</strong><span>Your YouTube and TikTok chat show up here while you're live. Turn on test viewers to rehearse the games.</span></div>
        ) : log.map((m) => (
          <div key={m.id} className={`msg${m.role === 'host' ? ' host' : ''}${m.bot ? ' bot' : ''}`}>
            <Avatar name={m.author} photo={m.photo} />
            <div className="msg-body">
              <span className={`msg-name ${m.role || ''}`}>{m.author}<RoleBadge role={m.bot ? '' : m.role} />{m.source === 'test' && <span className="role test">Test</span>}{m.source === 'tiktok' && <span className="role tt">TikTok</span>}{m.source === 'facebook' && <span className="role fb">Facebook</span>}{m.bot && <span className="role bot">Bot</span>}</span>
              <span className="msg-text">{m.text}</span>
            </div>
            <button className="msg-act" onClick={() => show(m)} title="Show on stream for 8 seconds" aria-label={`Show ${m.author}'s message on stream`}><Icon n="pin" s={15} /></button>
          </div>
        ))}
      </div>
      {!stick && <button className="jump" onClick={() => setStick(true)}>New messages<Icon n="down" s={14} /></button>}
      <form className="composer" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Test message: games see it, viewers don't" maxLength={200} autoComplete="off" aria-label="Test chat message" />
        <button className="btn sm primary" disabled={!text.trim()}>Send</button>
      </form>
    </div>
  );
}

type SideTab = 'sources' | 'chat' | 'games';

/** The right side of the studio: Sources (layers and properties), Chat, and Games. */
export function LivePanel({ only, sources }: { only?: 'chat'; sources?: React.ReactNode }) {
  const [saved, setTab] = useLocal<string>('vss.liveTab', sources ? 'sources' : 'chat');
  // Older versions had one tab per game: those land on Games now.
  const norm: SideTab = saved === 'sources' || saved === 'chat' ? saved : 'games';
  const tab: SideTab = norm === 'sources' && !sources ? 'chat' : norm;
  const log = useChatLog();
  const on = useGameActivity();
  // Picking a layer on the stage opens its properties.
  const selected = useStore((s) => s.selectedLayerId);
  const hasSources = !!sources;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (selected && hasSources) setTab('sources'); }, [selected, hasSources]);
  if (only) return <ChatPanel />;
  const body = tab === 'sources' ? sources : tab === 'chat' ? <ChatPanel /> : <GamesPanel />;
  const anyGame = on.any;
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
