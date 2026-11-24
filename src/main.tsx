import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import * as audio from './audio';
import { runControl } from './controlRuntime';
import { programCanvas, renderPerf } from './engine'; // also starts the render loop
import { runEngine } from './engineRuntime';
import { outputPerf } from './output';
import * as mediaSources from './mediaSources';
import { detectMode } from './mode';
import { startAppearance } from './ui/appearance';
import * as plugins from './plugins';
import { actions, getState, loadProject } from './store';
import './styles.css';

// Dev-only handle for automated tests and debugging in the console.
if (import.meta.env.DEV) Object.assign(window, { __vss: { actions, getState, audio, plugins, mediaSources, programCanvas } });

/** Pipeline timing → backend (/api/diag), to diagnose choppy output. Only from whatever makes the stream. */
function reportDiag() {
  setInterval(() => {
    fetch('/api/diag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ render: renderPerf(), output: { ...outputPerf }, visible: document.visibilityState }),
    }).catch(() => {});
  }, 5000);
}

void detectMode().then((mode) => {
  if (mode === 'engine') {
    // The hidden engine page: no studio UI.
    reportDiag();
    void runEngine();
  } else {
    void loadProject();
    if (mode === 'window') {
      // This window makes the stream itself.
      plugins.startPluginSync();
      mediaSources.startMediaSync();
      reportDiag();
    } else {
      runControl();
    }
    startAppearance();
    audio.enableAudioOnFirstGesture();
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  }
});
