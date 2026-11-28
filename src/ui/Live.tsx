import { useEffect, useRef, useState } from 'react';
import { gameApi, useBot, useChatLog, useYoutube, type ChatMsg } from '../games';
import { useStore } from '../store';
import { Avatar, Icon, RoleBadge, Switch, toast, useLocal } from './kit';
import { GamesPanel, useGameActivity, useTestViewers } from './Games';
import { TiktokChat } from './Tiktok';
import { FacebookChat } from './Facebook';

/* ---------- chat ---------- */
const YT_STATE: Record<string, string> = { connecting: 'Connecting…', live: 'Reading chat', reconnecting: 'Reconnecting…', ended: 'Chat ended', error: 'Chat problem' };

/** Messages that came in since you last looked at the chat (history from before counts as read). */
export function useUnreadChat(looking: boolean) {
  const log = useChatLog();
  const [seen, setSeen] = useState<string | null>(null);
  const lastId = log.length ? log[log.length - 1].id : null;
  useEffect(() => { if (lastId && (looking || seen === null)) setSeen(lastId); }, [looking, lastId, seen]);
  if (looking || !lastId || seen === null) return 0;
  const i = log.findIndex((m) => m.id === seen);
  return log.slice(i + 1).filter((m) => !m.bot).length;
}

function YoutubeChat() {
  const yt = useYoutube();
  const c = yt?.chat;
  if (c && c.state !== 'off') {
    return <span className={`chip xs ${c.state === 'live' ? 'next' : c.state === 'error' ? 'tally' : 'cue'}`}>{c.state === 'live' ? <span className="dot" /> : <Icon n="youtube" s={12} />}YouTube · {YT_STATE[c.state]}</span>;
  }
  if (yt?.connected) {
    return <button className="link small" onClick={() => gameApi('youtube/chat/start', 'POST', {}).then(() => toast('Connecting to your live chat')).catch((e) => toast(e.message, 'bad'))} title="For a live you started elsewhere, or after the connection dropped"><Icon n="youtube" s={14} />Connect YouTube chat</button>;
  }
  return <span className="src-idle" title="YouTube chat connects by itself when you go live on YouTube (sign in under Settings → Accounts)"><Icon n="youtube" s={14} />YouTube · when you go live</span>;
}

/** The host bot: one clearly named helper in the live chat. */
function HostBot() {
  const bot = useBot();
  if (!bot) return null;
  const on = bot.settings.enabled;
  const posting = bot.postsTo;
  const set = (enabled: boolean) => gameApi('bot', 'PUT', { enabled }).then(() => toast(enabled ? 'Host bot on' : 'Host bot off')).catch((e) => toast(e.message, 'bad'));
  const where = !on ? 'announces games' : posting === 'facebook' ? 'comments as your Page' : posting ? 'posts in YouTube chat' : 'preview, shown only here';
  return (
    <label className="helper" title="Announces games and winners, answers !games, and gives a tip when chat goes quiet. Its lines are marked 🤖.">
      <Switch on={on} onChange={set} label="Host bot" /><span>Host bot</span><span className="muted">· {where}</span>
    </label>
  );
}

function ChatSource() {
  const yt = useYoutube();
  const tv = useTestViewers();
  const c = yt?.chat;
  return (
    <div className="chat-source">
      <div className="cs-row">
        <span className="label">Chat from</span>
        <YoutubeChat />
        <TiktokChat compact />
        <FacebookChat compact />
      </div>
      <div className="cs-row">
        {tv.show && <label className="helper" title="Simulated chatters who play the games: only inside vStream, never on your stream"><Switch on={tv.on} onChange={(on) => tv.set(on ? 8 : 0)} label="Test viewers" /><span>Test viewers</span></label>}
        <HostBot />
      </div>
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
  // The list gets shorter (the phone keyboard opens): stay on the newest message.
  const stickRef = useRef(stick);
  stickRef.current = stick;
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (stickRef.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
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
          <div className="empty"><Icon n="chat" s={28} /><strong>No messages yet</strong><span>Chat from YouTube, TikTok and Facebook shows up here while you're live. Turn on test viewers to rehearse the games.</span></div>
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
        <input value={text} onChange={(e) => setText(e.target.value)} onFocus={() => setStick(true)} placeholder="Test message: only games see it" maxLength={200} autoComplete="off" aria-label="Test chat message" />
        {/* Keep the focus (and the phone keyboard) on the input: otherwise the keyboard closes on touch, the layout jumps and the tap misses. */}
        <button className="btn sm primary" disabled={!text.trim()} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>Send</button>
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
  const on = useGameActivity();
  const unread = useUnreadChat(tab === 'chat');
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
    ['chat', 'Chat', unread ? <span className="count new">{unread > 99 ? '99+' : unread}</span> : null],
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
