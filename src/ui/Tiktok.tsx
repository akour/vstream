import { useState } from 'react';
import { gameApi, useTiktok } from '../games';
import { Icon, toast } from './kit';

const TT_STATE: Record<string, string> = { connecting: 'Connecting…', waiting: 'Waiting for your LIVE', live: 'Reading chat', reconnecting: 'Reconnecting…', error: 'Chat problem' };

/** TikTok LIVE chat: by @username, no sign-in. Connects by itself when you go live on TikTok. */
export function TiktokChat({ compact }: { compact?: boolean }) {
  const tt = useTiktok();
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState('');
  if (!tt) return null;
  const c = tt.chat;
  const saveUser = (e: React.FormEvent) => {
    e.preventDefault();
    gameApi('tiktok/user', 'PUT', { user: name }).then(() => { setEdit(false); toast(name.trim() ? 'TikTok username saved' : 'TikTok chat removed'); }).catch((err) => toast(err.message, 'bad'));
  };
  if (edit || (!tt.user && !compact)) {
    return (
      <form className="tt-user" onSubmit={saveUser}>
        <Icon n="tiktok" s={15} />
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="@your_tiktok" maxLength={40} autoComplete="off" spellCheck={false} aria-label="TikTok username" />
        <button className="btn sm" disabled={!name.trim() && !tt.user}>{name.trim() || !tt.user ? 'Save' : 'Remove'}</button>
        {tt.user && <button type="button" className="link small" onClick={() => setEdit(false)}>Cancel</button>}
      </form>
    );
  }
  if (!tt.user) return <button className="link small" onClick={() => { setName(''); setEdit(true); }}><Icon n="tiktok" s={14} />Add TikTok chat</button>;
  const start = () => gameApi('tiktok/chat/start').then(() => toast(`Connecting to @${tt.user}'s TikTok chat`)).catch((e) => toast(e.message, 'bad'));
  const stop = () => gameApi('tiktok/chat/stop').catch((e) => toast(e.message, 'bad'));
  return (
    <span className="tt-row">
      {c.state === 'off'
        ? <button className="link small" onClick={start} title="Reads the chat of your TikTok LIVE"><Icon n="tiktok" s={14} />Connect TikTok chat</button>
        : <span className={`chip xs ${c.state === 'live' ? 'next' : c.state === 'error' ? 'tally' : 'cue'}`}>{c.state === 'live' ? <span className="dot" /> : <Icon n="tiktok" s={12} />}TikTok · {TT_STATE[c.state]}{c.state === 'live' && c.viewers != null ? ` · ${c.viewers} watching` : ''}</span>}
      <button className="link small muted" onClick={() => { setName(tt.user); setEdit(true); }} title="Change TikTok username">@{tt.user}</button>
      {c.state !== 'off' && <button className="link small" onClick={stop} aria-label="Stop reading TikTok chat">Stop</button>}
      {c.error && c.state !== 'live' && <span className="field-err">{c.error}</span>}
    </span>
  );
}
