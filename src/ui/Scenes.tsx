import { useRef, useState } from 'react';
import { actions, useStore } from '../store';
import type { Scene, TransitionKind } from '../types';
import { Icon, Seg, Thumb, toast, useOutside } from './kit';

export function TransitionPicker() {
  const t = useStore((s) => s.project.transition);
  return <Seg size="sm" value={t.kind} label="Transition" onChange={(k: TransitionKind) => actions.setTransition(k)} options={[['cut', 'Cut'], ['fade', 'Fade'], ['slide', 'Slide']]} />;
}

function SceneRow({ sc, i, control }: { sc: Scene; i: number; control: boolean }) {
  const live = useStore((s) => s.project.liveSceneId);
  const next = useStore((s) => s.project.previewSceneId);
  const editing = useStore((s) => s.editSceneId);
  const toId = useStore((s) => s.transition?.toId);
  const count = useStore((s) => s.project.scenes.length);
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const ref = useRef<HTMLLIElement>(null);
  useOutside(ref, () => { setMenu(false); setConfirmDel(false); }, menu);
  const onAir = sc.id === live || sc.id === toId;
  const isNext = sc.id === next && !onAir;
  const active = control ? isNext : sc.id === editing;
  const cls = `scene-row${active ? ' active' : ''}${onAir ? ' onair' : ''}${isNext && control ? ' isnext' : ''}`;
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
      <button className="scene-hit" onClick={() => (control ? actions.cue(sc.id) : actions.editScene(sc.id))}
        onDoubleClick={() => (control ? actions.putOnAir(sc.id) : setRenaming(true))}
        title={control ? 'Click to make it next · double-click to put it on air now' : 'Click to edit · double-click to rename'}>
        <Thumb sceneId={sc.id} w={46} />
        <span className="scene-meta">
          <span className="scene-name">{sc.name}</span>
          <span className="scene-sub">
            {onAir ? <span className="chip tally xs"><span className="dot" />On air</span>
              : isNext && control ? <span className="chip next xs">Next</span>
                : `${sc.layers.length} layer${sc.layers.length === 1 ? '' : 's'}`}
          </span>
        </span>
        {control && i < 9 && <kbd className="scene-key">{i + 1}</kbd>}
      </button>
      {!control && <button className="icon-btn scene-more" onClick={() => setMenu(!menu)} aria-label={`Options for ${sc.name}`} aria-expanded={menu}><Icon n="dots" /></button>}
      {menu && (
        <div className="menu scene-menu" role="menu">
          <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); setRenaming(true); }}><span className="menu-ico"><Icon n="edit" s={16} /></span><strong>Rename</strong></button>
          <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); const c = actions.duplicateScene(sc.id); actions.editScene(c.id); toast(`Duplicated ${sc.name}`); }}><span className="menu-ico"><Icon n="copy" s={16} /></span><strong>Duplicate</strong></button>
          <button role="menuitem" className="menu-item" disabled={i === 0} onClick={() => actions.moveScene(sc.id, -1)}><span className="menu-ico"><Icon n="up" s={16} /></span><strong>Move up</strong></button>
          <button role="menuitem" className="menu-item" disabled={i === count - 1} onClick={() => actions.moveScene(sc.id, 1)}><span className="menu-ico"><Icon n="down" s={16} /></span><strong>Move down</strong></button>
          {confirmDel
            ? <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); actions.deleteScene(sc.id); toast(`Deleted ${sc.name}`); }}><span className="menu-ico danger"><Icon n="trash" s={16} /></span><span><strong>Delete for good</strong><small>Its layers go too</small></span></button>
            : <button role="menuitem" className="menu-item" disabled={onAir || count < 2} onClick={() => setConfirmDel(true)}><span className="menu-ico"><Icon n="trash" s={16} /></span><span><strong>Delete</strong>{onAir && <small>On air: put another scene on air first</small>}</span></button>}
        </div>
      )}
    </li>
  );
}

export function ScenesRail() {
  const scenes = useStore((s) => s.project.scenes);
  const mode = useStore((s) => s.mode);
  const control = mode === 'control';
  return (
    <aside className="rail" aria-label="Scenes">
      <div className="sec-head">
        <span className="label">Scenes</span>
        <button className="icon-btn" onClick={() => { const sc = actions.addScene(); if (control) actions.setMode('edit'); toast(`Added ${sc.name}`); }} title="New scene" aria-label="New scene"><Icon n="plus" /></button>
      </div>
      <ol className="scene-list">{scenes.map((sc, i) => <SceneRow key={sc.id} sc={sc} i={i} control={control} />)}</ol>
      <div className="rail-foot">{control ? 'Click a scene to make it next, then Take. Keys 1–9 pick, Space takes.' : 'Click a scene to edit it. Double-click to rename.'}</div>
    </aside>
  );
}
