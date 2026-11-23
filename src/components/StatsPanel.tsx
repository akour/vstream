import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStats, type StatsSample, type StatsSummary } from '../games';

/**
 * Stream stats next to the preview: everything from YouTube Studio's live
 * analytics that matters while streaming, plus chat and output health — so
 * YouTube Studio doesn't need to stay open.
 */

const fmt = (n: number | null | undefined) => (n == null ? '—' : n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K` : n.toLocaleString());
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function duration(sec: number) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
const shortDuration = (sec: number) => (sec >= 3600 ? `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m` : `${Math.max(1, Math.round(sec / 60))}m`);

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(300);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** A "nice" axis maximum: 1, 2, 2.5 or 5 × 10^n, at or above v. */
function niceMax(v: number) {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return Math.max(4, m * p);
  return v;
}

interface Series { points: [number, number][]; color: string; kind?: 'area' | 'line' | 'bars'; label: string }

/** Time chart: area / line / bars over the stream, with a hover readout. */
function TimeChart({ series, height = 110, start, end, unit = '' }: { series: Series[]; height?: number; start: number; end: number; unit?: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 30, padR = 6, padT = 6, padB = 18;
  const iw = Math.max(10, w - padL - padR), ih = height - padT - padB;
  const span = Math.max(60_000, end - start);
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.points.map((p) => p[1]))));
  const x = (t: number) => padL + ((t - start) / span) * iw;
  const y = (v: number) => padT + ih - (v / max) * ih;
  const ticks = [0, max / 2, max];
  const xTicks = [start, start + span / 2, start + span];
  const hasData = series.some((s) => s.points.length);

  const hoverT = hover == null ? null : start + ((hover - padL) / iw) * span;
  const near = (pts: [number, number][]) => {
    if (hoverT == null || !pts.length) return null;
    let best = pts[0];
    for (const p of pts) if (Math.abs(p[0] - hoverT) < Math.abs(best[0] - hoverT)) best = p;
    return best;
  };

  return (
    <div ref={ref} className="tchart" onMouseMove={(e) => setHover(e.clientX - e.currentTarget.getBoundingClientRect().left)} onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={padL + iw} y1={y(v)} y2={y(v)} className="grid" />
            <text x={padL - 5} y={y(v) + 3.5} textAnchor="end" className="axis">{fmt(Math.round(v * 10) / 10)}</text>
          </g>
        ))}
        {xTicks.map((t, i) => (
          <text key={i} x={x(t)} y={height - 4} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} className="axis">{clock(t)}</text>
        ))}
        {series.map((s) => {
          if (!s.points.length) return null;
          if (s.kind === 'bars') {
            const bw = Math.max(1, (iw / (span / 60_000)) * 0.75);
            return <g key={s.label}>{s.points.map(([t, v]) => <rect key={t} x={x(t) - bw / 2} y={y(v)} width={bw} height={Math.max(0, padT + ih - y(v))} fill={s.color} rx={1} />)}</g>;
          }
          const d = s.points.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('');
          return (
            <g key={s.label}>
              {s.kind === 'area' && <path d={`${d}L${x(s.points[s.points.length - 1][0]).toFixed(1)},${padT + ih}L${x(s.points[0][0]).toFixed(1)},${padT + ih}Z`} fill={s.color} opacity={0.18} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth={1.6} strokeLinejoin="round" />
            </g>
          );
        })}
        {hoverT != null && hasData && hover! >= padL && <line x1={hover!} x2={hover!} y1={padT} y2={padT + ih} className="cursor" />}
        {!hasData && <text x={padL + iw / 2} y={padT + ih / 2} textAnchor="middle" className="axis">No data yet</text>}
      </svg>
      {hoverT != null && hasData && hover! >= padL && (
        <div className="tchart-tip" style={{ left: Math.min(hover! + 8, w - 120) }}>
          <b>{clock(hoverT)}</b>
          {series.map((s) => {
            const p = near(s.points);
            return p ? <div key={s.label}><i style={{ background: s.color }} />{s.label}: {fmt(p[1])}{unit}</div> : null;
          })}
        </div>
      )}
    </div>
  );
}

function Spark({ values, color = 'var(--accent)' }: { values: number[]; color?: string }) {
  if (values.length < 2) return <svg className="spark" />;
  const max = Math.max(1, ...values), w = 80, h = 22;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * w).toFixed(1)},${(h - 1 - (v / max) * (h - 2)).toFixed(1)}`).join('');
  return <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none"><path d={d} fill="none" stroke={color} strokeWidth={1.5} /></svg>;
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="stile">
      <span>{label}</span>
      <b style={tone ? { color: tone } : undefined}>{value}</b>
      {sub && <small>{sub}</small>}
    </div>
  );
}

const HEALTH: Record<string, { label: string; color: string }> = {
  good: { label: 'Excellent', color: 'var(--go)' },
  ok: { label: 'Good', color: '#9be15d' },
  bad: { label: 'Poor', color: 'var(--live)' },
  noData: { label: 'No data', color: 'var(--muted)' },
  revoked: { label: 'Revoked', color: 'var(--live)' },
};

/** Chat messages per minute, from the 15-second samples. */
function perMinute(samples: StatsSample[]): [number, number][] {
  const m = new Map<number, number>();
  for (const s of samples) {
    const k = Math.floor(s.t / 60_000) * 60_000 + 30_000;
    m.set(k, (m.get(k) ?? 0) + s.c);
  }
  return [...m.entries()];
}

export function StatsPanel() {
  const stats = useStats();
  const now = useNow();
  const s = stats?.summary ?? null;
  const last = stats?.history[0] ?? null;
  const samples = stats?.samples ?? [];

  const series = useMemo(() => ({
    viewers: samples.filter((x) => x.v != null).map((x) => [x.t, x.v!] as [number, number]),
    likes: samples.filter((x) => x.l != null).map((x) => [x.t, x.l!] as [number, number]),
    chat: perMinute(samples),
    fps: samples.filter((x) => x.f != null).map((x) => [x.t, x.f!] as [number, number]),
    kbps: samples.filter((x) => x.b != null).map((x) => [x.t, x.b! / 1000] as [number, number]),
    views: (stats?.views ?? []).map((x) => [x.t, x.n] as [number, number]),
  }), [samples, stats?.views]);

  if (!stats) return <div className="col stats"><div className="panel muted">Connecting…</div></div>;

  const start = s?.startedAt ?? now;
  const end = Math.max(start + 60_000, now);
  const yt = s?.destination === 'youtube';
  const onYoutube = !!s?.videoId;
  const health = s?.health ? HEALTH[s.health.status] ?? HEALTH.noData : null;

  return (
    <div className="col stats">
      <section className="panel">
        <div className="stats-head">
          {s ? <span className="pill-live">● LIVE {duration((now - s.startedAt) / 1000)}</span> : <span className="pill-off">OFFLINE</span>}
          {s?.videoId && s.destination === 'youtube' && (
            <a className="stats-link" href={`https://studio.youtube.com/video/${s.videoId}/livestreaming`} target="_blank" rel="noreferrer">YouTube Studio ↗</a>
          )}
        </div>
        {s ? (
          <>
            {s.title && <div className="stats-title">{s.title}</div>}
            <div className="stiles">
              <Tile label="Watching now" value={fmt(s.viewers)} sub={s.peak != null ? `peak ${fmt(s.peak)}` : undefined} tone="#7aa7ff" />
              <Tile label="Avg watching" value={fmt(s.avgViewers)} />
              <Tile label="Views" value={fmt(s.views)} />
              <Tile label="Likes" value={fmt(s.likes)} tone="#ff7eb6" />
              <Tile label="Chat / min" value={String(s.chatPerMin)} sub="last 5 min" tone="#b58cff" />
              <Tile label="Messages" value={fmt(s.messages)} sub={`${fmt(s.chatters)} chatters`} />
              <Tile label="Subscribers" value={fmt(s.subscribers)} sub={s.subsGained != null ? `${s.subsGained >= 0 ? '+' : ''}${s.subsGained} this stream` : undefined} />
              <Tile label="Cards printed" value={fmt(s.cards)} />
              <Tile label="Output" value={s.fps != null ? `${Math.round(s.fps)} fps` : '—'} sub={s.kbps != null ? `${(s.kbps / 1000).toFixed(1)} Mbps` : undefined} />
            </div>
            {!onYoutube && <p className="hint">Viewers, likes and views appear when streaming to YouTube (or with a YouTube chat attached).</p>}
          </>
        ) : (
          <p className="hint">Numbers and charts appear here while you stream.</p>
        )}
      </section>

      {s && (
        <>
          <section className="panel">
            <h3 className="stats-h">Concurrent viewers</h3>
            <TimeChart start={start} end={end} series={[{ points: series.viewers, color: '#7aa7ff', kind: 'area', label: 'Watching' }]} />
          </section>
          <section className="panel">
            <h3 className="stats-h">Chat rate <small>messages per minute</small></h3>
            <TimeChart start={start} end={end} height={90} series={[{ points: series.chat, color: '#b58cff', kind: 'bars', label: 'Messages' }]} />
          </section>
          <section className="panel">
            <h3 className="stats-h">Likes &amp; views</h3>
            <TimeChart start={start} end={end} height={90} series={[{ points: series.likes, color: '#ff7eb6', label: 'Likes' }]} />
            <TimeChart start={start} end={end} height={90} series={[{ points: series.views, color: '#5ee0c0', label: 'Views' }]} />
          </section>
          <section className="panel">
            <h3 className="stats-h">Stream health</h3>
            {yt && (
              <div className="health">
                <span className="dot" style={{ background: health?.color ?? 'var(--muted)' }} />
                YouTube: <b style={{ color: health?.color }}>{health?.label ?? 'checking…'}</b>
                {s.restarts > 0 && <span className="muted"> · {s.restarts} reconnect{s.restarts === 1 ? '' : 's'}</span>}
              </div>
            )}
            {s.health?.issues.filter((i) => i.severity !== 'info').slice(0, 3).map((i) => (
              <p key={i.reason} className={`hint issue ${i.severity}`}>{i.description || i.reason}</p>
            ))}
            <TimeChart start={start} end={end} height={70} series={[{ points: series.fps, color: 'var(--go)', label: 'FPS' }]} />
            <TimeChart start={start} end={end} height={70} unit=" Mbps" series={[{ points: series.kbps, color: '#ffb547', label: 'Bitrate' }]} />
          </section>
        </>
      )}

      {stats.history.length > 0 && (
        <section className="panel">
          <h3 className="stats-h">Past streams</h3>
          <div className="past">
            {stats.history.slice(0, 8).map((h: StatsSummary) => (
              <div key={h.startedAt} className="past-row" title={h.title}>
                <div>
                  <b>{new Date(h.startedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</b> · {shortDuration(h.seconds)}
                  <small>peak {fmt(h.peak)} · avg {fmt(h.avgViewers)} · {fmt(h.messages)} msgs</small>
                </div>
                <Spark values={h.curve ?? []} />
              </div>
            ))}
          </div>
          {!s && last && <p className="hint">Last stream: {fmt(last.likes)} likes, {fmt(last.views)} views, {fmt(last.chatters)} chatters{last.subsGained != null ? `, ${last.subsGained >= 0 ? '+' : ''}${last.subsGained} subscribers` : ''}.</p>}
        </section>
      )}

      <p className="hint stats-foot">
        Viewers and likes update every 15 s; views and health every 2 min{stats.quotaPaused ? ' (paused: YouTube API allowance used up — viewers, likes and chat still work)' : ''}.
        Average view duration is only in YouTube Studio.
      </p>
    </div>
  );
}
