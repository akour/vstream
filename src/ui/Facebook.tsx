import { useState } from 'react';
import { gameApi, useFacebook } from '../games';
import { Icon, toast } from './kit';

const FB_STATE: Record<string, string> = { finding: 'Finding your live video…', waiting: 'Waiting for your live video', live: 'Reading comments', error: 'Chat problem' };

/** One-time setup: your own Meta app (App ID + secret). Shows the address to paste into it. */
function FacebookSetup({ onDone }: { onDone?: () => void }) {
  const fb = useFacebook();
  const [appId, setAppId] = useState(fb?.appId || '');
  const [secret, setSecret] = useState('');
  const redirect = `${location.origin}/oauth/facebook/callback`;
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    gameApi('facebook/credentials', 'PUT', { appId, appSecret: secret }).then(() => { setSecret(''); toast('Meta app saved'); onDone?.(); }).catch((err) => toast(err.message, 'bad'));
  };
  return (
    <form className="fb-setup" onSubmit={save}>
      <ol className="small muted">
        <li>Open <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com/apps</a> → <b>Create app</b> → use case <b>Other</b> → type <b>Business</b>.</li>
        <li>Add <b>Facebook Login for Business</b> (or Facebook Login). In its settings, under <b>Valid OAuth Redirect URIs</b>, paste:
          <span className="copy-row"><code>{redirect}</code><button type="button" className="link small" onClick={() => navigator.clipboard.writeText(redirect).then(() => toast('Copied'))}>Copy</button></span></li>
        <li>App settings → Basic: copy the <b>App ID</b> and <b>App secret</b> here. The app can stay in development mode.</li>
      </ol>
      <div className="input-row">
        <input value={appId} onChange={(e) => setAppId(e.target.value.trim())} placeholder="App ID" inputMode="numeric" autoComplete="off" aria-label="Meta App ID" />
        <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="App secret" autoComplete="off" aria-label="Meta App secret" />
        <button className="btn sm" disabled={!appId || !secret.trim()}>Save</button>
      </div>
    </form>
  );
}

/** Facebook Page chat: set up once, connect, and it reads comments by itself when you go live on Facebook. */
export function FacebookChat({ compact }: { compact?: boolean }) {
  const fb = useFacebook();
  const [setup, setSetup] = useState(false);
  if (!fb) return null;
  const c = fb.chat;
  const connect = () => window.open(`/api/facebook/connect?origin=${encodeURIComponent(location.origin)}`, '_blank');
  if (compact && !fb.connected) return null; // the Chat tab shows it once it's set up (Go live → Facebook sets it up)
  if (setup || !fb.configured) {
    return (
      <div className="fb-box">
        <span className="small">Facebook only shares live comments from a <b>Page</b> (not a personal profile), through your own free Meta app.</span>
        <FacebookSetup onDone={() => setSetup(false)} />
        {fb.configured && <button className="link small" onClick={() => setSetup(false)}>Cancel</button>}
      </div>
    );
  }
  if (!fb.connected || fb.needsReauth) {
    return (
      <span className="tt-row">
        <button className="btn sm fb" onClick={connect}><Icon n="facebook" s={15} />{fb.needsReauth ? 'Connect Facebook again' : 'Connect Facebook'}</button>
        <button className="link small muted" onClick={() => setSetup(true)}>Meta app settings</button>
        <span className="muted small">Pick your Page and allow everything Facebook asks.</span>
      </span>
    );
  }
  const start = () => gameApi('facebook/chat/start').then(() => toast(`Looking for ${fb.pageName}'s live video`)).catch((e) => toast(e.message, 'bad'));
  const stop = () => gameApi('facebook/chat/stop').catch((e) => toast(e.message, 'bad'));
  const pickPage = (pageId: string) => gameApi('facebook/page', 'PUT', { pageId }).catch((e) => toast(e.message, 'bad'));
  return (
    <span className="tt-row">
      {c.state === 'off'
        ? <button className="link small" onClick={start} title="Reads the comments of your Page's live video"><Icon n="facebook" s={14} />Connect Facebook chat</button>
        : <span className={`chip xs ${c.state === 'live' ? 'next' : c.state === 'error' ? 'tally' : 'cue'}`}>{c.state === 'live' ? <span className="dot" /> : <Icon n="facebook" s={12} />}Facebook · {FB_STATE[c.state]}{c.state === 'live' && c.viewers != null ? ` · ${c.viewers} watching` : ''}</span>}
      {fb.pages.length > 1 && !compact
        ? <select className="sel-sm" value={fb.pageId} onChange={(e) => pickPage(e.target.value)} aria-label="Facebook Page">{fb.pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        : <span className="muted small">{fb.pageName}</span>}
      {c.state !== 'off' && <button className="link small" onClick={stop} aria-label="Stop reading Facebook chat">Stop</button>}
      {!compact && c.state === 'off' && <button className="link small muted" onClick={() => gameApi('facebook/disconnect').then(() => toast('Facebook disconnected')).catch((e) => toast(e.message, 'bad'))}>Disconnect</button>}
      {c.error && c.state !== 'live' && <span className="field-err">{c.error}</span>}
      {c.hiddenNames && <span className="field-err">Facebook is hiding some commenters' names, so games count each of their comments as a new player.</span>}
    </span>
  );
}
