import { useState } from 'react';
import { gameApi, useYoutube, type YoutubeStatus } from '../games';

/**
 * The one YouTube connection: credentials → Google sign-in. Used for both the
 * stream (address/key, broadcast) and the chat games.
 */
export function YoutubeAccount({ busy }: { busy: boolean }) {
  const yt = useYoutube();
  const [creds, setCreds] = useState('');
  const [err, setErr] = useState('');
  const call = (p: Promise<unknown>) => p.then(() => setErr('')).catch((e) => setErr(e.message));
  if (!yt) return <p className="hint">Connecting…</p>;

  const signIn = (
    <button className="primary" onClick={() => window.open('/api/youtube/connect', '_blank')}>
      {yt.needsReauth ? 'Sign in again to allow streaming' : 'Sign in with Google'}
    </button>
  );

  return (
    <div className="yt">
      {!yt.configured ? (
        <>
          <p className="hint">One sign-in covers streaming and chat games.</p>
          {yt.deckCredentialsAvailable && <button onClick={() => call(gameApi('youtube/import-deck'))}>Use Deck Studio's Google credentials</button>}
          <textarea rows={2} placeholder='Or paste the "Desktop app" OAuth client JSON from Google Cloud' value={creds} onChange={(e) => setCreds(e.target.value)} />
          {creds.trim() && <button onClick={() => call(gameApi('youtube/credentials', 'PUT', { credentialDocument: creds }).then(() => setCreds('')))}>Save credentials</button>}
        </>
      ) : !yt.connected || yt.needsReauth ? (
        signIn
      ) : (
        <div className="yt-account">
          <span><b className="yt-logo">▶</b> {yt.channelTitle || 'YouTube connected'}</span>
          <button className="link" disabled={busy} onClick={() => confirm('Disconnect your YouTube account from vStream?') && call(gameApi('youtube/disconnect'))}>Disconnect</button>
        </div>
      )}
      {err && <p className="warn">{err}</p>}
    </div>
  );
}

const PHASE: Record<YoutubeStatus['broadcast']['phase'], string> = {
  idle: '', 'waiting-feed': 'Waiting for YouTube to receive the feed…', creating: 'Creating the broadcast and going live…',
  live: 'Live on YouTube', ending: 'Ending the broadcast…', ended: 'Broadcast ended', error: 'YouTube error',
};

export function BroadcastStatus() {
  const yt = useYoutube();
  const b = yt?.broadcast;
  if (!b || b.phase === 'idle') return null;
  return (
    <div className={`yt-state s-${b.phase === 'live' ? 'live' : b.phase === 'error' ? 'error' : 'off'}`}>
      {PHASE[b.phase]}{b.title && b.phase !== 'error' && ` · ${b.title}`}
      {b.watchUrl && (b.phase === 'live' || b.phase === 'ended') && <> · <a href={b.watchUrl} target="_blank" rel="noreferrer">open on YouTube</a></>}
      {b.error && <div className="warn">{b.error}</div>}
    </div>
  );
}
