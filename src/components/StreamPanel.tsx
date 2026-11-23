import { useEffect, useState } from 'react';
import { listDevices } from '../media';
import { renderPerf } from '../engine';
import { BUSY_STATES, outputPerf, rejoinIfLive, startOutput, stopOutput, useOutputStatus } from '../output';
import { useYoutube } from '../games';
import { useEngineInfo } from '../control';
import { isControl } from '../mode';
import { BroadcastStatus, YoutubeAccount } from './YoutubeAccount';

interface Settings {
  destination: 'file' | 'youtube' | 'rtmp';
  youtubeTitle: string;
  youtubePrivacy: 'public' | 'unlisted' | 'private';
  rtmpUrl: string;
  hasStreamKey: boolean;
  encoder: 'libx264' | 'h264_nvenc' | 'h264_vaapi';
  videoBitrateKbps: number;
  quality: 1280 | 1920;
  engine: 'server' | 'window';
}

const MIC_KEY = 'vss.micDeviceId';

/** Live pipeline health, refreshed every second. */
function PerfLine({ running }: { running: boolean }) {
  const [, setN] = useState(0);
  const [remote, setRemote] = useState<{ render: ReturnType<typeof renderPerf>; output: typeof outputPerf } | null>(null);
  useEffect(() => {
    const t = setInterval(() => {
      setN((n) => n + 1);
      // Control mode: the engine's numbers (it reports them to the backend).
      if (isControl()) fetch('/api/diag').then((r) => r.json()).then((d) => setRemote(d.studio?.render ? d.studio : null)).catch(() => {});
    }, 1000);
    return () => clearInterval(t);
  }, []);
  if (isControl() && !remote) return null;
  const r = isControl() ? remote!.render : renderPerf();
  const o = isControl() ? remote!.output : outputPerf;
  const bad = r.fps < 28 || r.late > 5;
  return (
    <div className={`hint${bad ? ' warn' : ''}`}>
      {isControl() ? 'Engine' : 'Render'} {r.fps} fps · {r.late}% late ticks · worst gap {r.worstMs} ms
      {running && ` · fresh frames ${o.sent}, held ${o.dropped}`}
    </div>
  );
}

/** Where the stream is made: the vStream engine on the backend, or this window. */
function EngineRow({ settings, busy, save }: { settings: Settings; busy: boolean; save: (p: Partial<Settings>) => Promise<unknown> }) {
  const info = useEngineInfo();
  const label = { running: '● running', starting: 'starting…', down: 'not running', unknown: 'connecting…' }[info.state];
  return (
    <div className="engine-row">
      <label className="field"><span>Stream made by</span>
        <select value={settings.engine} disabled={busy}
          title={busy ? 'End the stream first, then switch.' : undefined}
          onChange={async (e) => { await save({ engine: e.target.value as Settings['engine'] }); location.reload(); }}>
          <option value="server">vStream engine (recommended)</option>
          <option value="window">This window</option>
        </select>
      </label>
      {settings.engine === 'server' && (
        <p className={`hint${info.state === 'running' ? '' : ' warn'}`}>
          Engine {label}{info.error ? ` · ${info.error}` : ''}. It draws and streams in the background, so this window only controls it, and closing it never affects the stream.
        </p>
      )}
    </div>
  );
}

export function StreamPanel() {
  const status = useOutputStatus();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [mic, setMic] = useState<string>(() => {
    try { return localStorage.getItem(MIC_KEY) ?? ''; } catch { return ''; }
  });
  const busy = BUSY_STATES.includes(status.state);
  const yt = useYoutube();

  // A stream already running (this window was reloaded or reopened): rejoin it.
  useEffect(() => {
    if (!settings) return;
    void rejoinIfLive({ micDeviceId: mic === 'none' ? null : mic, quality: settings.quality });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!settings]);
  // Closing the window doesn't end the stream, but say so before it happens.
  useEffect(() => {
    if (!busy || isControl()) return; // with the engine, closing this window is harmless
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then(setSettings).catch(() => setError('Backend not reachable.'));
    listDevices('audioinput').then(setMics).catch(() => {});
  }, []);

  async function save(patch: Record<string, unknown>) {
    setError('');
    const res = await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    const json = await res.json();
    if (!res.ok) return setError(json.error);
    setSettings(json);
  }

  function chooseMic(v: string) {
    setMic(v);
    try { localStorage.setItem(MIC_KEY, v); } catch { /* per-viewer convenience only */ }
  }

  if (!settings) return <section className="panel"><header className="panel-head"><h2>Stream</h2></header><p className="empty">{error || 'Loading…'}</p></section>;

  const dest = settings.destination;
  const live = dest !== 'file';
  const ytReady = !!yt?.connected && !yt.needsReauth;
  const canStart = dest === 'file' || (dest === 'youtube' ? ytReady : settings.hasStreamKey);
  const speedLow = status.stats && status.stats.speed < 0.95;

  return (
    <section className="panel">
      <header className="panel-head"><h2>Stream</h2></header>
      <div className="form">
        <div className="seg">
          <button className={dest === 'file' ? 'on' : ''} disabled={busy} onClick={() => save({ destination: 'file' })}>Test recording</button>
          <button className={dest === 'youtube' ? 'on' : ''} disabled={busy} onClick={() => save({ destination: 'youtube' })}>YouTube</button>
          <button className={dest === 'rtmp' ? 'on' : ''} disabled={busy} onClick={() => save({ destination: 'rtmp' })}>Custom RTMP</button>
        </div>
        {dest === 'youtube' && (
          <>
            <YoutubeAccount busy={busy} />
            {ytReady && (
              <div className="grid2">
                <label className="field" style={{ gridColumn: '1 / -1' }}><span>Title</span>
                  <input defaultValue={settings.youtubeTitle} key={settings.youtubeTitle} maxLength={100} disabled={busy}
                    onBlur={(e) => e.target.value.trim() !== settings.youtubeTitle && save({ youtubeTitle: e.target.value })} />
                </label>
                <label className="field"><span>Privacy</span>
                  <select value={settings.youtubePrivacy} disabled={busy} onChange={(e) => save({ youtubePrivacy: e.target.value })}>
                    <option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option>
                  </select>
                </label>
              </div>
            )}
            {ytReady && <p className="hint">Start streaming creates the broadcast, goes live and connects the chat games to its chat. The 1080×1920 feed shows as a vertical (Shorts) live.</p>}
            <BroadcastStatus />
          </>
        )}
        {dest === 'rtmp' && (
          <>
            <label className="field"><span>Server URL</span>
              <input defaultValue={settings.rtmpUrl} disabled={busy} onBlur={(e) => e.target.value !== settings.rtmpUrl && save({ rtmpUrl: e.target.value })} />
            </label>
            <label className="field"><span>Stream key {settings.hasStreamKey && <em className="ok">· saved</em>}</span>
              <div className="btn-row">
                <input type="password" autoComplete="off" placeholder={settings.hasStreamKey ? '•••••••• (paste to replace)' : 'Paste from YouTube Studio'}
                  value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} />
                <button disabled={!key.trim() || busy} onClick={async () => { await save({ streamKey: key }); setKey(''); }}>Save</button>
              </div>
            </label>
            <p className="hint">Any RTMP service (TikTok, Twitch, …): paste the server URL and stream key it gives you.</p>
          </>
        )}
        <div className="grid2">
          <label className="field"><span>Microphone</span>
            <select value={mic} disabled={busy} onChange={(e) => chooseMic(e.target.value)}>
              <option value="">System default</option>
              <option value="none">No microphone (silent)</option>
              {mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Mic ${i + 1}`}</option>)}
            </select>
          </label>
          <label className="field"><span>Encoder</span>
            <select value={settings.encoder} disabled={busy} onChange={(e) => save({ encoder: e.target.value })}>
              <option value="libx264">x264 (CPU)</option>
              <option value="h264_nvenc">NVENC (NVIDIA)</option>
              <option value="h264_vaapi">VAAPI (Intel/AMD)</option>
            </select>
          </label>
          <label className="field"><span>Quality</span>
            <select value={settings.quality} disabled={busy} onChange={(e) => save({ quality: +e.target.value })}
              title="Chrome encodes the studio picture in software before FFmpeg's hardware encode. 720p keeps a steady 30 fps on this laptop; 1080p needs more CPU headroom.">
              <option value={1280}>720p · smooth</option>
              <option value={1920}>1080p · needs CPU</option>
            </select>
          </label>
          <label className="field"><span>Bitrate (kbps)</span>
            <input type="number" min={1000} max={20000} step={500} defaultValue={settings.videoBitrateKbps} disabled={busy}
              onBlur={(e) => +e.target.value !== settings.videoBitrateKbps && save({ videoBitrateKbps: +e.target.value })} />
          </label>
        </div>

        {busy ? (
          <button className="danger big" disabled={status.state === 'stopping'} onClick={stopOutput}>
            {status.state === 'stopping' ? 'Stopping…' : live ? 'End stream' : 'Stop recording'}
          </button>
        ) : (
          <button className="go big" disabled={!canStart}
            onClick={() => {
              const where = dest === 'youtube' ? `YouTube as ${settings.youtubePrivacy} ("${settings.youtubeTitle}")` : 'your RTMP destination';
              if (live && !confirm(`Start streaming to ${where} now? Viewers may see it immediately.`)) return;
              startOutput({ micDeviceId: mic === 'none' ? null : mic, quality: settings.quality });
            }}>
            {live ? 'Start streaming' : 'Start test recording'}
          </button>
        )}

        <div className={`status s-${status.state}`}>
          <strong>{status.state.toUpperCase()}</strong>
          {status.stats && <span> · {status.stats.time} · {status.stats.fps} fps · {status.stats.bitrate} · {status.stats.speed}x</span>}
          {status.file && <div className="hint">Saved to data/recordings/{status.file}</div>}
          {speedLow && <div className="warn">Encoder is falling behind (speed &lt; 1x). Try a hardware encoder or lower bitrate.</div>}
          {status.state === 'reconnecting' && <div className="warn">Connection to {dest === 'youtube' ? 'YouTube' : 'the destination'} dropped: reconnecting by itself{status.restarts ? ` (attempt ${status.restarts})` : ''}. The broadcast stays up.</div>}
          {status.rejoining && <div className="warn">Reconnecting this window to the running stream…</div>}
          {status.holding && !status.rejoining && status.state === 'live' && <div className="warn">Viewers see a frozen picture: the studio's video isn't reaching the output.</div>}
          {status.error && <div className="warn">{status.error}</div>}
          {status.notice && <div className="warn">{status.notice}</div>}
        </div>
        <PerfLine running={busy} />
        <EngineRow settings={settings} busy={busy} save={save} />
        {error && <p className="warn">{error}</p>}
        {!isControl() && <p className="hint">Only “End stream” here, or ending the broadcast on YouTube, ends a stream. If this window closes or reloads, the stream stays up (viewers see the last frame) until you open vStream again.</p>}
      </div>
    </section>
  );
}
