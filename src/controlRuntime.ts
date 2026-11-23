import { playRemoteMonitor } from './audio';
import { TAG_MONITOR, connectControl, onControlBinary, onControlOpen, sendControl } from './control';
import { wireControlOutput } from './output';
import { startRemote } from './remote';
import { editingSceneId, getState, subscribe } from './store';

/**
 * Studio window while the engine runs on the backend: every change to the
 * scenes (and any running transition) goes to the engine right away, and the
 * engine's monitor audio plays on this computer's speakers.
 */
export function runControl() {
  startRemote();
  wireControlOutput();

  let last: { project: unknown; transition: unknown; edit: string } | null = null;
  let timer: number | undefined;
  const send = () => {
    timer = undefined;
    const { project, transition } = getState();
    last = { project, transition, edit: editingSceneId(project) };
    sendControl({
      type: 'state',
      project,
      transition: transition && { ...transition, elapsed: performance.now() - transition.start },
      editSceneId: editingSceneId(project),
    });
  };
  subscribe(() => {
    const { project, transition, loaded } = getState();
    if (!loaded) return;
    if (last && last.project === project && last.transition === transition && last.edit === editingSceneId(project)) return;
    // Transitions and scene switches go immediately; dragging sends at most ~30 updates a second.
    if (transition !== last?.transition) {
      clearTimeout(timer);
      send();
    } else timer ??= window.setTimeout(send, 33);
  });
  onControlOpen(() => {
    if (getState().loaded) send();
  });
  onControlBinary((tag, data) => {
    if (tag === TAG_MONITOR) playRemoteMonitor(data.slice().buffer);
  });
  connectControl();
}
