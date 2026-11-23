import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  plugins: [react()],
  // The version this window was built as, to tell when it's older than the running backend (→ Ctrl+R).
  define: { __VSS_VERSION__: JSON.stringify(version) },
});
