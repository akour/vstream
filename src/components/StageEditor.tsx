import { useEffect, useRef, useState } from 'react';
import { attachView } from '../engine';
import { actions, editingSceneId, findScene, getState, useStore } from '../store';
import { CANVAS_H, CANVAS_W, type Layer } from '../types';

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const SNAP = 14; // canvas px

interface Drag {
  id: string;
  mode: 'move' | Handle;
  startX: number;
  startY: number;
  orig: Pick<Layer, 'x' | 'y' | 'w' | 'h'>;
}

/** Snap a value to the nearest guide within SNAP px. Returns [value, guide|null]. */
function snap(v: number, guides: number[]): [number, number | null] {
  for (const g of guides) if (Math.abs(v - g) < SNAP) return [g, g];
  return [v, null];
}

export function StageEditor() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const scene = useStore((s) => findScene(s.project, editingSceneId(s.project)));
  const selectedId = useStore((s) => s.selectedLayerId);
  const selected = scene.layers.find((l) => l.id === selectedId);

  useEffect(() => attachView(canvasRef.current!, 'edit'), []);

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * CANVAS_W, y: ((e.clientY - r.top) / r.height) * CANVAS_H };
  };

  function begin(e: React.PointerEvent, id: string, mode: Drag['mode']) {
    const layer = findScene(getState().project, editingSceneId(getState().project)).layers.find((l) => l.id === id);
    if (!layer || layer.locked) return;
    e.stopPropagation();
    overlayRef.current!.setPointerCapture(e.pointerId);
    const p = toCanvas(e);
    drag.current = { id, mode, startX: p.x, startY: p.y, orig: { x: layer.x, y: layer.y, w: layer.w, h: layer.h } };
  }

  function onPointerDown(e: React.PointerEvent) {
    const p = toCanvas(e);
    // Hit-test from the top of the stack down.
    const hit = [...scene.layers].reverse().find((l) => l.visible && p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h);
    actions.selectLayer(hit?.id ?? null);
    if (hit) begin(e, hit.id, 'move');
  }

  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = toCanvas(e);
    const dx = p.x - d.startX;
    const dy = p.y - d.startY;
    let { x, y, w, h } = d.orig;
    let gx: number | null = null;
    let gy: number | null = null;

    if (d.mode === 'move') {
      x += dx;
      y += dy;
      if (!e.altKey) {
        // Snap left/center/right and top/middle/bottom edges to canvas edges and center.
        const xs = [0, CANVAS_W / 2, CANVAS_W];
        const ys = [0, CANVAS_H / 2, CANVAS_H];
        for (const off of [0, w / 2, w]) {
          const [v, g] = snap(x + off, xs);
          if (g !== null) { x = v - off; gx = g; break; }
        }
        for (const off of [0, h / 2, h]) {
          const [v, g] = snap(y + off, ys);
          if (g !== null) { y = v - off; gy = g; break; }
        }
      }
    } else {
      const m = d.mode;
      if (m.includes('e')) w = d.orig.w + dx;
      if (m.includes('s')) h = d.orig.h + dy;
      if (m.includes('w')) { w = d.orig.w - dx; x = d.orig.x + dx; }
      if (m.includes('n')) { h = d.orig.h - dy; y = d.orig.y + dy; }
      if (e.shiftKey && m.length === 2) {
        // Keep the aspect ratio on corner handles.
        const ratio = d.orig.w / d.orig.h;
        if (Math.abs(dx) > Math.abs(dy)) {
          const nh = w / ratio;
          if (m.includes('n')) y = d.orig.y + d.orig.h - nh;
          h = nh;
        } else {
          const nw = h * ratio;
          if (m.includes('w')) x = d.orig.x + d.orig.w - nw;
          w = nw;
        }
      }
      const min = 20;
      if (w < min) { if (m.includes('w')) x -= min - w; w = min; }
      if (h < min) { if (m.includes('n')) y -= min - h; h = min; }
    }
    setGuides({ x: gx, y: gy });
    actions.updateLayer(d.id, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  }

  function onPointerUp(e: React.PointerEvent) {
    if (overlayRef.current?.hasPointerCapture(e.pointerId)) overlayRef.current.releasePointerCapture(e.pointerId);
    drag.current = null;
    setGuides({ x: null, y: null });
  }

  const pct = (v: number, total: number) => `${(v / total) * 100}%`;

  return (
    <div className="stage">
      <canvas ref={canvasRef} className="stage-canvas" />
      <div
        ref={overlayRef}
        className="stage-overlay"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {guides.x !== null && <div className="guide guide-v" style={{ left: pct(guides.x, CANVAS_W) }} />}
        {guides.y !== null && <div className="guide guide-h" style={{ top: pct(guides.y, CANVAS_H) }} />}
        {selected && selected.visible && (
          <div
            className={`selection${selected.locked ? ' locked' : ''}`}
            style={{ left: pct(selected.x, CANVAS_W), top: pct(selected.y, CANVAS_H), width: pct(selected.w, CANVAS_W), height: pct(selected.h, CANVAS_H) }}
          >
            {!selected.locked &&
              HANDLES.map((hd) => <div key={hd} className={`handle h-${hd}`} onPointerDown={(e) => begin(e, selected.id, hd)} />)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Read-only monitor of the program output. */
export function ProgramMonitor() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => attachView(ref.current!, 'program'), []);
  return (
    <div className="stage">
      <canvas ref={ref} className="stage-canvas" />
    </div>
  );
}
