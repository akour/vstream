import { useState, useSyncExternalStore } from 'react';
import { RARITY, type FanCard } from '../cards';
import { useStats, type LeaderRow, type StatsSample, type StatsSummary } from '../games';
import { Icon, Kpi, Spark, fmtNum, human, openSheet, timecode, toast, useSize } from './kit';
import { saveSettings } from './settings';

/* ---------- recap (after a stream, or a past stream) ---------- */
export interface Recap { summary: StatsSummary; samples: StatsSample[]; leaders: LeaderRow[]; best: FanCard[]; fresh: boolean }
let recap: Recap | null = null;
const recapListeners = new Set<() => void>();
export const openRecap = (r: Recap | null) => { recap = r; recapListeners.forEach((l) => l()); };
export const useRecap = () => useSyncExternalStore((l) => (recapListeners.add(l), () => recapListeners.delete(l)), () => recap);

/* ---------- charts ---------- */
const niceMax = (v: number) => { if (v <= 0) return 4; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return Math.max(4, m * p); return v; };
interface Series { points: [number, number][]; label: string; color: string; kind?: 'area' | 'line' | 'bars' }

/** Values over stream time (seconds from the start), with a hover readout. */
function TimeChart({ series, height = 190, unit = '' }: { series: Series[]; height?: number; unit?: string }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 40, r: 12, t: 14, b: 24 };
  const iw = Math.max(10, w - pad.l - pad.r), ih = height - pad.t - pad.b;
  const all = series.flatMap((s) => s.points);
  const end = Math.max(60, ...all.map((p) => p[0]));
  const max = niceMax(Math.max(0, ...all.map((p) => p[1])));
  const x = (t: number) => pad.l + (t / end) * iw;
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const hoverT = hover == null ? null : ((hover - pad.l) / iw) * end;
  const near = (pts: [number, number][]) => {
    if (hoverT == null || !pts.length) return null;
    let best = pts[0];
    for (const p of pts) if (Math.abs(p[0] - hoverT) < Math.abs(best[0] - hoverT)) best = p;
    return best;
  };
  return (
    <div ref={ref} className="chart" onPointerMove={(e) => setHover(e.clientX - e.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setHover(null)}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label={series.map((s) => s.label).join(', ') + ' over the stream'}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}><line x1={pad.l} x2={w - pad.r} y1={y(max * f)} y2={y(max * f)} className="grid" />
              <text x={pad.l - 8} y={y(max * f) + 4} textAnchor="end" className="axis">{fmtNum(max * f)}</text></g>
          ))}
          {[0, end / 2, end].map((t, i) => <text key={i} x={x(t)} y={height - 6} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} className="axis">{timecode(t)}</text>)}
          {series.map((s) => {
            if (!s.points.length) return null;
            if (s.kind === 'bars') {
              const bw = Math.max(1.5, (iw / Math.max(1, end / 60)) * 0.7);
              return <g key={s.label}>{s.points.map(([t, v]) => <rect key={t} x={x(t) - bw / 2} y={y(v)} width={bw} height={Math.max(0, pad.t + ih - y(v))} rx={1.5} style={{ fill: s.color }} />)}</g>;
            }
            const d = s.points.map(([t, v], i) => `${i ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`).join('');
            const last = s.points[s.points.length - 1];
            return (
              <g key={s.label}>
                {s.kind !== 'line' && <path d={`${d}L${x(last[0]).toFixed(1)},${pad.t + ih}L${x(s.points[0][0]).toFixed(1)},${pad.t + ih}Z`} style={{ fill: s.color, fillOpacity: 0.14 }} />}
                <path d={d} style={{ fill: 'none', stroke: s.color, strokeWidth: 2, strokeLinejoin: 'round' }} />
                <circle cx={x(last[0])} cy={y(last[1])} r={3.5} style={{ fill: s.color }} />
              </g>
            );
          })}
          {hover != null && hover >= pad.l && all.length > 0 && <line x1={hover} x2={hover} y1={pad.t} y2={pad.t + ih} className="cursor" />}
          {!all.length && <text x={pad.l + iw / 2} y={pad.t + ih / 2} textAnchor="middle" className="axis">No data yet</text>}
        </svg>
      )}
      {hoverT != null && hover! >= pad.l && all.length > 0 && (
        <div className="tip" style={{ left: Math.min(Math.max(hover!, 70), w - 70) }}>
          <span className="mono">{timecode(hoverT)}</span>
          {series.map((s) => { const p = near(s.points); return p ? <span key={s.label}> · <i className="key" style={{ background: s.color }} />{s.label} <strong className="mono">{fmtNum(p[1])}{unit}</strong></span> : null; })}
        </div>
      )}
    </div>
  );
}
function Bars({ items, height = 180 }: { items: { label: string; v: number }[]; height?: number }) {
  const [ref, { w }] = useSize<HTMLDivElement>();
  const pad = { l: 36, r: 6, t: 20, b: 26 };
  const max = niceMax(Math.max(1, ...items.map((i) => i.v)));
  const iw = Math.max(1, w - pad.l - pad.r), ih = height - pad.t - pad.b, bw = iw / Math.max(1, items.length);
  return (
    <div className="chart" ref={ref}>
      {w > 0 && (
        <svg width={w} height={height} role="img" aria-label="Average viewers per stream">
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={pad.l} x2={w - pad.r} y1={pad.t + ih - f * ih} y2={pad.t + ih - f * ih} className="grid" /><text x={pad.l - 8} y={pad.t + ih - f * ih + 4} textAnchor="end" className="axis">{fmtNum(max * f)}</text></g>)}
          {items.map((it, i) => {
            const h = (it.v / max) * ih, cx = pad.l + i * bw + bw / 2;
            return (
              <g key={i}>
                <rect x={cx - bw * 0.28} y={pad.t + ih - h} width={bw * 0.56} height={h} rx={4} style={{ fill: i === items.length - 1 ? 'var(--cue)' : 'var(--line-strong)' }} />
                <text x={cx} y={pad.t + ih - h - 6} textAnchor="middle" className="axis v">{fmtNum(it.v)}</text>
                <text x={cx} y={height - 7} textAnchor="middle" className="axis">{it.label}</text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

const rel = (samples: StatsSample[], start: number, pick: (s: StatsSample) => number | null): [number, number][] =>
  samples.filter((s) => pick(s) != null).map((s) => [Math.max(0, (s.t - start) / 1000), pick(s)!]);
/** Chat messages per minute from the 15-second samples. */
function perMinute(samples: StatsSample[], start: number): [number, number][] {
  const m = new Map<number, number>();
  for (const s of samples) { const k = Math.floor((s.t - start) / 60_000); m.set(k, (m.get(k) ?? 0) + s.c); }
  return [...m.entries()].map(([k, v]) => [k * 60 + 30, v]);
}
/** The busiest chat minutes, at least a few minutes apart: good moments to clip. */
function moments(samples: StatsSample[], start: number) {
  const mins = perMinute(samples, start).sort((a, b) => b[1] - a[1]);
  const out: [number, number][] = [];
  for (const m of mins) { if (out.length >= 3 || m[1] < 3) break; if (out.every((o) => Math.abs(o[0] - m[0]) >= 180)) out.push(m); }
  return out.sort((a, b) => a[0] - b[0]);
}
const fmtDay = (t: number) => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const studioLink = (videoId: string) => `https://studio.youtube.com/video/${encodeURIComponent(videoId)}/livestreaming`;
const HEALTH: Record<string, [string, 'ok' | 'warn' | 'bad' | undefined]> = { good: ['Excellent', 'ok'], ok: ['Good', 'ok'], bad: ['Poor', 'bad'], noData: ['No data', undefined], revoked: ['Revoked', 'bad'] };

export function RecapScreen({ r, onBack }: { r: Recap; onBack: () => void }) {
  const s = r.summary;
  const [copied, setCopied] = useState(-1);
  const viewers: [number, number][] = r.samples.length ? rel(r.samples, s.startedAt, (x) => x.v) : (s.curve ?? []).map((v, i, a) => [Math.round((i * s.seconds) / Math.max(1, a.length - 1)), v]);
  const best = moments(r.samples, s.startedAt);
  const test = s.destination === 'file';
  const copy = (t: number) => {
    const done = () => { setCopied(t); setTimeout(() => setCopied(-1), 1800); };
    navigator.clipboard?.writeText(timecode(t)).then(done, () => toast('Could not copy; the time is ' + timecode(t)));
  };
  return (
    <div className="screen"><div className="page">
      <div><button className="btn ghost sm" onClick={onBack}><Icon n="back" s={16} />Back to the studio</button></div>
      <header className="recap-head">
        <p className="label">{r.fresh ? (test ? 'Recording stopped' : 'Stream ended') : 'Stream recap'} · {fmtDay(s.startedAt)}</p>
        <h1>{s.title || (test ? 'Test recording' : 'Your stream')}</h1>
        <p className="recap-dur"><span className="mono">{timecode(s.seconds)}</span>{test ? 'test recording' : 'on air'}</p>
      </header>
      {test ? (
        // A test recording has no audience: only what it can tell you.
        <section className="kpis k3">
          <Kpi k="Messages" v={fmtNum(s.messages)} sub={`${fmtNum(s.chatters)} people chatted`} />
          <Kpi k="Fan cards printed" v={fmtNum(s.cards)} />
          <Kpi k="Reconnects" v={fmtNum(s.restarts)} tone={s.restarts ? 'warn' : undefined} />
        </section>
      ) : (
        <>
          <section className="kpis k4">
            <Kpi k="Peak viewers" v={fmtNum(s.peak)} /><Kpi k="Average viewers" v={fmtNum(s.avgViewers)} />
            <Kpi k="Messages" v={fmtNum(s.messages)} sub={`${fmtNum(s.chatters)} people chatted`} />
            <Kpi k="Likes" v={fmtNum(s.likes)} sub={s.subsGained != null ? `${s.subsGained >= 0 ? '+' : ''}${s.subsGained} subscribers` : undefined} />
          </section>
          <section className="kpis k4">
            <Kpi k="Views" v={fmtNum(s.views)} /><Kpi k="Fan cards printed" v={fmtNum(s.cards)} />
            <Kpi k="Reconnects" v={fmtNum(s.restarts)} tone={s.restarts ? 'warn' : undefined} />
            <Kpi k="Stream health" v={s.health ? HEALTH[s.health.status]?.[0] ?? s.health.status : '—'} tone={s.health ? HEALTH[s.health.status]?.[1] : undefined} />
          </section>
          <section className="card"><div className="card-head"><h2>Viewers</h2>{viewers.length > 1 && <span className="muted small">Hover for exact numbers</span>}</div>
            {viewers.length > 1 ? <TimeChart series={[{ points: viewers, label: 'Watching', color: 'var(--cue)' }]} /> : <p className="muted small">No viewer numbers for this stream.</p>}
          </section>
        </>
      )}
      <div className="two">
        <section className="card"><div className="card-head"><h2>Moments to clip</h2><span className="muted small">When chat was busiest</span></div>
          {best.length ? (
            <ol className="moments">{best.map(([t, n]) => (
              <li key={t}><span className="mono">{timecode(t)}</span><span className="muted small">{n} messages that minute</span>
                <button className="btn sm ghost" onClick={() => copy(t)}><Icon n="copy" s={14} />{copied === t ? 'Copied' : 'Copy time'}</button></li>
            ))}</ol>
          ) : <p className="muted small">{r.samples.length ? 'Chat was too quiet to pick out moments.' : 'Moments are found for streams recorded since this version.'}</p>}
        </section>
        <section className="card"><div className="card-head"><h2>{r.leaders.length ? 'Trivia leaders' : 'Best fan cards'}</h2></div>
          {r.leaders.length ? <ol className="board">{r.leaders.slice(0, 5).map((l, i) => <li key={l.name}><span className="rank">{i + 1}</span><span>{l.name}</span><span className="mono">{l.points}</span></li>)}</ol>
            : r.best.length ? <ol className="board">{r.best.slice(0, 5).map((c) => <li key={c.no}><span className="rank">#{c.no}</span><span>{c.name}</span><span className="small" style={{ color: RARITY[c.rarity].color }}>{RARITY[c.rarity].label}</span></li>)}</ol>
              : <p className="muted small">No games played this time.</p>}
        </section>
      </div>
      <div className="recap-actions">
        <button className="btn primary" onClick={onBack}>Back to the studio</button>
        {s.videoId && <a className="btn" href={studioLink(s.videoId)} target="_blank" rel="noreferrer">Open in YouTube Studio<Icon n="external" s={14} /></a>}
      </div>
    </div></div>
  );
}

/* ---------- insights page ---------- */
export function Insights() {
  const stats = useStats();
  if (!stats) return <div className="page"><div className="empty"><span className="spin" />Loading your numbers…</div></div>;
  const s = stats.summary;
  const live = stats.live && s;
  const hist = stats.history;
  // Test recordings are listed, but nobody watched them: they'd drag every average to zero.
  const recent = hist.filter((h) => h.destination !== 'file').slice(0, 7);
  const tests = hist.length - hist.filter((h) => h.destination !== 'file').length;
  const sum = (k: keyof StatsSummary) => recent.reduce((a, h) => a + ((h[k] as number) || 0), 0);
  const best = recent.reduce<StatsSummary | null>((b, h) => (!b || (h.peak ?? 0) > (b.peak ?? 0) ? h : b), null);
  const health = s?.health ? HEALTH[s.health.status] : null;
  return (
    <div className="page insights-page">
      <header className="page-head"><div><p className="label">Insights</p><h1>How your streams are doing</h1></div>
        {live && s.videoId && <a className="btn sm" href={studioLink(s.videoId)} target="_blank" rel="noreferrer">YouTube Studio<Icon n="external" s={14} /></a>}</header>
      {live && (
        <section className="card">
          <div className="card-head"><h2>Right now</h2><span className={`chip xs ${s.destination === 'file' ? 'cue' : 'tally'}`}><span className="dot pulse" />{s.destination === 'file' ? 'Recording' : 'Live'} · <span className="mono">{timecode(s.seconds)}</span></span></div>
          <div className="kpis k4">
            <Kpi k="Watching" v={fmtNum(s.viewers)} sub={`Peak ${fmtNum(s.peak)} · avg ${fmtNum(s.avgViewers)}`} />
            <Kpi k="Chat" v={`${(s.chatPerMin ?? 0).toFixed(1)}/min`} sub={`${fmtNum(s.messages)} messages · ${fmtNum(s.chatters)} people`} />
            <Kpi k="Likes · views" v={`${fmtNum(s.likes)} · ${fmtNum(s.views)}`} sub={s.subsGained != null ? `${s.subsGained >= 0 ? '+' : ''}${s.subsGained} subscribers` : 'Subscribers update every 10 min'} />
            <Kpi k="Stream health" v={health ? health[0] : '—'} tone={health?.[1]} sub={`${s.fps ?? '—'} fps · ${s.kbps != null ? (s.kbps / 1000).toFixed(1) : '—'} Mbps · ${s.restarts} reconnects`} />
          </div>
          {s.health?.issues?.length ? <div className="note warn"><Icon n="warn" s={16} /><div>{s.health.issues.slice(0, 3).map((i) => <div key={i.reason}>{i.description || i.reason}</div>)}</div></div> : null}
          <h3 className="chart-title">Viewers</h3>
          <TimeChart series={[{ points: rel(stats.samples, s.startedAt, (x) => x.v), label: 'Watching', color: 'var(--cue)' }]} />
          <div className="two">
            <div><h3 className="chart-title">Chat messages per minute</h3><TimeChart height={150} series={[{ points: perMinute(stats.samples, s.startedAt), label: 'Messages', color: 'var(--info)', kind: 'bars' }]} /></div>
            <div><h3 className="chart-title">Output frame rate</h3><TimeChart height={150} unit=" fps" series={[{ points: rel(stats.samples, s.startedAt, (x) => x.f), label: 'Frame rate', color: 'var(--next)', kind: 'line' }]} /></div>
          </div>
          {stats.quotaPaused && <p className="field-h">YouTube's daily data allowance ran out, so views, health and subscribers pause for 15 minutes. Viewers, likes and chat keep updating.</p>}
        </section>
      )}
      {recent.length > 0 && (
        <>
          <section className="kpis k4">
            <Kpi k="Hours streamed" v={(sum('seconds') / 3600).toFixed(1)} sub={`Last ${recent.length} stream${recent.length === 1 ? '' : 's'}`} />
            <Kpi k="Average viewers" v={fmtNum(Math.round(recent.reduce((a, h) => a + (h.avgViewers ?? 0), 0) / recent.length))} sub="Per stream" />
            <Kpi k="Best peak" v={fmtNum(best?.peak)} sub={best?.title || fmtDay(best!.startedAt)} />
            <Kpi k="Messages" v={fmtNum(sum('messages'))} sub={`${fmtNum(sum('cards'))} fan cards printed`} />
          </section>
          <section className="card"><div className="card-head"><h2>Average viewers per stream</h2><span className="muted small">Oldest to newest</span></div>
            <Bars items={[...recent].reverse().map((h) => ({ label: new Date(h.startedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), v: h.avgViewers ?? 0 }))} />
          </section>
        </>
      )}
      {!recent.length && !live && (
        <section className="card"><div className="empty"><Icon n="stats" s={28} /><strong>No streams yet</strong>
          <span>{tests ? 'Only test recordings so far: they are listed below but left out of the numbers. ' : ''}After your first stream you'll see viewers over time, the busiest chat moments, and how each stream compares.</span>
          {!tests && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => { void saveSettings({ destination: 'file' }).then(() => openSheet('golive')); }}><Icon n="rec" s={15} />Try a test recording</button>}</div></section>
      )}
      {hist.length > 0 && (
          <section className="card"><div className="card-head"><h2>Past streams</h2><span className="muted small">Select one for its recap</span></div>
            <div className="table-wrap"><table className="streams">
              <thead><tr><th>Date</th><th>Title</th><th className="r">Length</th><th className="r">Peak</th><th className="r">Avg</th><th className="r">Messages</th><th>Viewers</th></tr></thead>
              <tbody>{hist.map((h) => (
                <tr key={h.startedAt} tabIndex={0} onClick={() => openRecap({ summary: h, samples: [], leaders: [], best: [], fresh: false })} onKeyDown={(e) => e.key === 'Enter' && openRecap({ summary: h, samples: [], leaders: [], best: [], fresh: false })}>
                  <td>{fmtDay(h.startedAt)}</td><td className="ttl">{h.destination === 'file' ? <span className="muted">Test recording</span> : h.title || 'Stream'}</td>
                  <td className="r">{human(h.seconds)}</td><td className="r">{fmtNum(h.peak)}</td><td className="r">{fmtNum(h.avgViewers)}</td><td className="r">{fmtNum(h.messages)}</td>
                  <td><Spark values={h.curve ?? []} w={80} h={22} /></td>
                </tr>
              ))}</tbody>
            </table></div>
          </section>
      )}
    </div>
  );
}
