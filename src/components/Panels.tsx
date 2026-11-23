import { useState } from 'react';
import { actions, editingSceneId, findScene, useStore } from '../store';
import type { LayerPatch, LayerType } from '../types';

/** The card machine: a transparent full-screen layer, meant to sit over your camera. */
export const CARD_MACHINE: LayerPatch = { game: 'cards', name: 'Fan Cards', background: '' };

const ICONS: Record<LayerType, string> = { camera: '◉', screen: '▭', image: '▨', text: 'T', plugin: '◈', media: '▶', game: '🎮' };

export function ScenesPanel() {
  const project = useStore((s) => s.project);
  const transitioning = useStore((s) => s.transition);
  const [editing, setEditing] = useState<string | null>(null);
  const active = editingSceneId(project);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>Scenes</h2>
        <button className="icon-btn" title="Add scene" onClick={actions.addScene}>＋</button>
      </header>
      <ul className="list">
        {project.scenes.map((sc, i) => {
          const live = sc.id === project.liveSceneId || sc.id === transitioning?.toId;
          return (
            <li
              key={sc.id}
              className={`row${sc.id === active ? ' active' : ''}`}
              onClick={() => actions.selectScene(sc.id)}
              onDoubleClick={() => setEditing(sc.id)}
            >
              {editing === sc.id ? (
                <input
                  autoFocus
                  className="rename"
                  defaultValue={sc.name}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => { actions.renameScene(sc.id, e.target.value.trim() || sc.name); setEditing(null); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                />
              ) : (
                <span className="row-name">{sc.name}</span>
              )}
              {live && <span className="badge live">LIVE</span>}
              <span className="row-tools" onClick={(e) => e.stopPropagation()}>
                <button title="Move up" disabled={i === 0} onClick={() => actions.moveScene(sc.id, -1)}>↑</button>
                <button title="Move down" disabled={i === project.scenes.length - 1} onClick={() => actions.moveScene(sc.id, 1)}>↓</button>
                <button title="Duplicate" onClick={() => actions.duplicateScene(sc.id)}>⧉</button>
                <button title={live ? 'Cannot delete the live scene' : 'Delete'} disabled={live || project.scenes.length <= 1}
                  onClick={() => confirm(`Delete scene "${sc.name}"?`) && actions.deleteScene(sc.id)}>✕</button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function SourcesPanel() {
  const scene = useStore((s) => findScene(s.project, editingSceneId(s.project)));
  const selectedId = useStore((s) => s.selectedLayerId);
  const [menu, setMenu] = useState(false);
  const top = [...scene.layers].reverse(); // show the top of the stack first

  const add = (t: LayerType, patch?: LayerPatch) => {
    actions.addLayer(t, patch);
    setMenu(false);
  };

  return (
    <section className="panel grow">
      <header className="panel-head">
        <h2>Sources <small>· {scene.name}</small></h2>
        <button className="icon-btn" title="Add source" onClick={() => setMenu((m) => !m)}>＋</button>
      </header>
      {menu && (
        <div className="add-menu">
          {(['camera', 'screen', 'image', 'text', 'media', 'plugin'] as LayerType[]).map((t) => (
            <button key={t} onClick={() => add(t)}><span className="ico">{ICONS[t]}</span>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
          <button onClick={() => add('game', CARD_MACHINE)}><span className="ico">⭐</span>Fan Cards (game)</button>
          <button onClick={() => add('game')}><span className="ico">{ICONS.game}</span>Paint Clash (game)</button>
        </div>
      )}
      {top.length === 0 && <p className="empty">No sources yet. Press ＋ to add a camera, screen, image, text or plugin.</p>}
      <ul className="list">
        {top.map((l, i) => (
          <li key={l.id} className={`row${l.id === selectedId ? ' active' : ''}${l.visible ? '' : ' dim'}`} onClick={() => actions.selectLayer(l.id)}>
            <span className="ico">{ICONS[l.type]}</span>
            <span className="row-name">{l.name}</span>
            <span className="row-tools" onClick={(e) => e.stopPropagation()}>
              <button title={l.visible ? 'Hide' : 'Show'} onClick={() => actions.updateLayer(l.id, { visible: !l.visible })}>{l.visible ? '👁' : '◌'}</button>
              <button title={l.locked ? 'Unlock' : 'Lock'} onClick={() => actions.updateLayer(l.id, { locked: !l.locked })}>{l.locked ? '🔒' : '🔓'}</button>
              <button title="Bring forward" disabled={i === 0} onClick={() => actions.moveLayer(l.id, 1)}>↑</button>
              <button title="Send backward" disabled={i === top.length - 1} onClick={() => actions.moveLayer(l.id, -1)}>↓</button>
              <button title="Remove" onClick={() => actions.removeLayer(l.id)}>✕</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
