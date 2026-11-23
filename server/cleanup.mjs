import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, readJson, writeJson } from './storage.mjs';

/**
 * One-time tidy-ups of saved data for things that were removed from vStream.
 * Runs at startup; does nothing once the data is clean.
 */
export async function cleanUpData() {
  // A removed chat game (v0.5.2): its layers, the scenes made for it, and its saved scores.
  await fs.rm(path.join(DATA_DIR, 'paint.json'), { force: true });
  const project = await readJson('project.json', null);
  if (!project?.scenes?.length) return;
  const isOld = (l) => l.type === 'game' && l.game !== 'cards';
  let changed = false;
  let scenes = project.scenes.map((sc) => {
    const layers = sc.layers.filter((l) => !isOld(l));
    if (layers.length !== sc.layers.length) changed = true;
    return { ...sc, layers };
  });
  const keep = scenes.filter((sc) => !/paint/i.test(sc.name || ''));
  if (keep.length && keep.length !== scenes.length) {
    scenes = keep;
    changed = true;
  }
  if (!changed) return;
  const ids = new Set(scenes.map((sc) => sc.id));
  const first = scenes[0].id;
  await writeJson(`project.before-cleanup-${Date.now()}.json`, project, 0o600); // just in case
  await writeJson('project.json', {
    ...project,
    scenes,
    liveSceneId: ids.has(project.liveSceneId) ? project.liveSceneId : first,
    previewSceneId: ids.has(project.previewSceneId) ? project.previewSceneId : first,
  });
  console.log('[cleanup] removed the old chat game from the saved scenes');
}
