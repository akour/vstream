/**
 * The vStream Android app (android/) hosts the studio in a WebView and exposes a few
 * helpers as window.vstreamApp. In a normal browser it's absent and nothing here does anything.
 */
interface NativeApp {
  keepAwake(on: boolean): void;
  address(): string;
  changeAddress(): void;
  version(): string;
}
declare global {
  interface Window {
    vstreamApp?: NativeApp;
    /** Called by the app on Back: true when the studio handled it (closed a sheet, went back to Scenes). */
    vstreamBack?: () => boolean;
  }
}

export const nativeApp = (): NativeApp | undefined => (typeof window === 'undefined' ? undefined : window.vstreamApp);

/** Back handlers, newest first (the phone layout registers one to go back to Scenes). */
const backs: (() => boolean)[] = [];
export function onBack(fn: () => boolean) {
  backs.unshift(fn);
  return () => { const i = backs.indexOf(fn); if (i >= 0) backs.splice(i, 1); };
}
export const runBack = () => backs.some((fn) => fn());
