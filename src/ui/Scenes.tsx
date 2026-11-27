import { useEffect, useRef, useState } from 'react';
import { actions, useStore } from '../store';
import type { Scene, TransitionKind } from '../types';
import { Icon, Seg, Thumb, toast, useOutside } from './kit';

export function TransitionPicker({ vertical }: { vertical?: boolean }) {
  const t = useStore((s) => s.project.transition);
  return (
    <div className={`trans-pick${vertical ? ' vertical' : ''}`}>
      <Seg size="sm" value={t.kind} label="Transition" onChange={(k: TransitionKind) => actions.setTransition(k)} options={[['cut', 'Cut'], ['fade', 'Fade'], ['slide', 'Slide']]} />
      {t.kind !== 'cut' && (
        <label className="trans-ms" title="Transition length">
          <input type="number" min={100} max={3000} step={50} value={t.durationMs} aria-label="Transition length in milliseconds"
            onChange={(e) => actions.setTransition(t.kind, Math.min(3000, Math.max(0, +e.target.value || 0)))} />ms
        </label>
      )}
    </div>
  );
}

function SceneRow({ sc, i, studio }: { sc: Scene; i: number; studio: boolean }) {
  const live = useStore((s) => s.project.liveSceneId);
  const preview = useStore((s) => s.project.previewSceneId);
  const toId = useStore((s) => s.transition?.toId);
  const count = useStore((s) => s.project.scenes.length);
  const [renaming, setRenaming] = useState(false);
  // The menu is fixed to the window: the scene list scrolls, and would cut it off.
  const [menu, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const ref = useRef<HTMLLIElement>(null);
  const close = () => { setMenuAt(null); setConfirmDel(false); };
  const openAt = (x: number, y: number) => setMenuAt({ x: Math.max(8, Math.min(x, innerWidth - 236)), y: Math.max(8, Math.min(y, innerHeight - 300)) });
  useOutside(ref, close, !!menu);
  useEffect(() => {
    if (!menu) return;
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('resize', close); document.removeEventListener('scroll', close, true); };
  }, [menu]);
  const onAir = sc.id === live || sc.id === toId;
  const inPreview = studio && sc.id === preview;
  const active = studio ? inPreview : sc.id === live;
  const cls = `scene-row${active ? ' active' : ''}${onAir ? ' onair' : ''}${inPreview && !onAir ? ' isnext' : ''}`;
  const finishRename = (v: string) => { actions.renameScene(sc.id, v.trim() || sc.name); setRenaming(false); };

  if (renaming) {
    return (
      <li className={cls}>
        <form className="scene-rename" onSubmit={(e) => { e.preventDefault(); finishRename((e.currentTarget.elements.namedItem('nm') as HTMLInputElement).value); }}>
          <Thumb sceneId={sc.id} w={46} />
          <input name="nm" defaultValue={sc.name} autoFocus maxLength={40} aria-label="Scene name" onBlur={(e) => finishRename(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)} />
        </form>
      </li>
    );
  }
  return (
    <li className={cls} ref={ref}>
      <button className="scene-hit" onClick={() => actions.selectScene(sc.id)} onDoubleClick={() => setRenaming(true)}
        onContextMenu={(e) => { e.preventDefault(); openAt(e.clientX, e.clientY); }}
        title={`${studio ? 'Click to load it into Preview' : 'Click to switch to it on air'} · double-click to rename · right-click for more`}>
        <Thumb sceneId={sc.id} w={46} />
        <span className="scene-meta">
          <span className="scene-name">{sc.name}</span>
          <span className="scene-sub">
            {onAir && <span className="chip tally xs"><span className="dot" />On air</span>}
            {inPreview && <span className="chip next xs">Preview</span>}
            {!onAir && !inPreview && `${sc.layers.length} layer${sc.layers.length === 1 ? '' : 's'}`}
          </span>
        </span>
        {i < 9 && <kbd className="scene-key">{i + 1}</kbd>}
      </button>
      <button className="icon-btn scene-more" onClick={(e) => { if (menu) return close(); const r = e.currentTarget.getBoundingClientRect(); openAt(r.left, r.bottom + 4); }} aria-label={`Options for ${sc.name}`} aria-expanded={!!menu}><Icon n="dots" /></button>
      {menu && (
        <div className="menu scene-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button role="menuitem" className="menu-item" onClick={() => { close(); setRenaming(true); }}><span className="menu-ico"><Icon n="edit" s={16} /></span><strong>Rename</strong></button>
          <button role="menuitem" className="menu-item" onClick={() => { close(); actions.duplicateScene(sc.id); toast(`Duplicated ${sc.name}`); }}><span className="menu-ico"><Icon n="copy" s={16} /></span><strong>Duplicate</strong></button>
          <button role="menuitem" className="menu-item" disabled={i === 0} onClick={() => actions.moveScene(sc.id, -1)}><span className="menu-ico"><Icon n="up" s={16} /></span><strong>Move up</strong></button>
          <button role="menuitem" className="menu-item" disabled={i === count - 1} onClick={() => actions.moveScene(sc.id, 1)}><span className="menu-ico"><Icon n="down" s={16} /></span><strong>Move down</strong></button>
          {confirmDel
            ? <button role="menuitem" className="menu-item" onClick={() => { close(); actions.deleteScene(sc.id); toast(`Deleted ${sc.name}`); }}><span className="menu-ico danger"><Icon n="trash" s={16} /></span><span><strong>Delete for good</strong><small>Its layers go too</small></span></button>
            : <button role="menuitem" className="menu-item" disabled={onAir || count < 2} onClick={() => setConfirmDel(true)}><span className="menu-ico"><Icon n="trash" s={16} /></span><span><strong>Delete</strong>{onAir && <small>On air: put another scene on air first</small>}</span></button>}
        </div>
      )}
    </li>
  );
}

export function ScenesRail() {
  const scenes = useStore((s) => s.project.scenes);
  const studio = useStore((s) => s.project.studioMode);
  return (
    <aside className="rail" aria-label="Scenes">
      <div className="sec-head"><span className="label">Scenes</span></div>
      <ol className="scene-list">
        {scenes.map((sc, i) => <SceneRow key={sc.id} sc={sc} i={i} studio={studio} />)}
        <li><button className="scene-add" onClick={() => { const sc = actions.addScene(); toast(`Added ${sc.name}`); }} title="New scene" aria-label="New scene"><Icon n="plus" s={16} /><span>New scene</span></button></li>
      </ol>
      <div className="rail-foot">{studio ? 'Click a scene to load it into Preview, edit it, then hit Transition (Space). Keys 1–9 pick.' : 'Click a scene to switch to it on air. Turn on Studio mode to prepare a scene before it goes on air.'}</div>
    </aside>
  );
}
