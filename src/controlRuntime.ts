import { playRemoteMonitor } from './audio';
import { TAG_MONITOR, TAG_MONITOR_OPUS, connectControl, onControlBinary, onControlOpen, sendControl } from './control';
import { createOpusDecoder, type OpusDecoderHandle } from './opus';
import { wireControlOutput } from './output';
import { startRemote } from './remote';
import { startRemoteCamSender } from './remoteCam';
import { getState, subscribe } from './store';

/**
 * Studio window while the engine runs on the backend: every change to the
 * scenes (and any running transition) goes to the engine right away, and the
 * engine's monitor audio plays on this computer's speakers.
 */
export function runControl() {
  startRemote();
  wireControlOutput();
  startRemoteCamSender(); // this device's camera, when a layer in the stream uses it

  let last: { project: unknown; transition: unknown; edit: string } | null = null;
  let timer: number | undefined;
  const send = () => {
    timer = undefined;
    const { project, transition } = getState();
    last = { project, transition, edit: getState().targetSceneId };
    sendControl({
      type: 'state',
      project,
      transition: transition && { ...transition, elapsed: performance.now() - transition.start },
      editSceneId: getState().targetSceneId,
    });
  };
  subscribe(() => {
    const { project, transition, loaded } = getState();
    if (!loaded) return;
    if (last && last.project === project && last.transition === transition && last.edit === getState().targetSceneId) return;
    // Transitions and scene switches go immediately; dragging sends at most ~30 updates a second.
    if (transition !== last?.transition) {
      clearTimeout(timer);
      send();
    } else timer ??= window.setTimeout(send, 33);
  });
  // Previews come 10 times a second while this window is on screen, rarely while it isn't.
  const sendView = () => sendControl({ type: 'view', visible: document.visibilityState === 'visible' });
  document.addEventListener('visibilitychange', sendView);
  onControlOpen(() => {
    if (getState().loaded) send();
    sendView();
  });
  let monitor: OpusDecoderHandle | null = null;
  onControlBinary((tag, data) => {
    if (tag === TAG_MONITOR) playRemoteMonitor(data.slice().buffer);
    else if (tag === TAG_MONITOR_OPUS) {
      monitor ??= createOpusDecoder((pcm) => playRemoteMonitor(pcm));
      monitor.push(data.slice());
    }
  });
  connectControl();
}
