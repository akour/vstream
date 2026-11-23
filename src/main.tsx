import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import * as audio from './audio';
import { programCanvas, renderPerf } from './engine'; // also starts the render loop
import { outputPerf } from './output';
import * as mediaSources from './mediaSources';
import * as plugins from './plugins';
import { actions, getState, loadProject } from './store';
import './styles.css';

// Dev-only handle for automated tests and debugging in the console.
if (import.meta.env.DEV) Object.assign(window, { __vss: { actions, getState, audio, plugins, mediaSources, programCanvas } });

loadProject();
plugins.startPluginSync();
mediaSources.startMediaSync();
audio.enableAudioOnFirstGesture();

// Pipeline timing → backend (/api/diag), to diagnose choppy output on this machine.
setInterval(() => {
  fetch('/api/diag', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ render: renderPerf(), output: { ...outputPerf }, visible: document.visibilityState }),
  }).catch(() => {});
}, 5000);
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
