/**
 * The app's start in a browser at a relay's `/app` (PEN-201, PEN-202), before anything renders
 * or opens a store: who is signed in (`/app/session`), Is This Your Computer? the first time,
 * this browser's storage for the answer (this-browser.ts), then the relay's bridge
 * (app-bridge.ts) as `window.penmossDesktop` and the relay's words for where notebooks are.
 * Signed out, it goes to the relay's sign-in, which comes back here.
 */
import { RELAY_WORDS, setHostWords } from '../sources/host-words';
import { appDesktop, type AppSession } from './app-bridge';
import { answeredMode, keptBrowserId, startIn, tellRelay } from './this-browser';

/** The sign-in, back to where the app is now (preserving query and `#fragment`, PEN-351). */
function signInAgain(): Promise<never> {
  const back = window.location.pathname + window.location.search + window.location.hash;
  window.location.replace(`/sign-in?next=${encodeURIComponent(back)}`);
  return new Promise<never>(() => undefined);
}

/** Offline: the notebooks kept here open, and sync once the relay answers again. */
const OFFLINE: AppSession = {
  login: '',
  csrf: '',
  mode: 'kept',
  relay: '',
  version: 'offline',
  app: null,
};

export async function startOnRelay(): Promise<void> {
  const response = await fetch('/app/session', { credentials: 'same-origin' }).catch(() => null);
  if (response?.status === 401) await signInAgain();
  const session = response?.ok ? ((await response.json()) as AppSession) : OFFLINE;
  setHostWords(RELAY_WORDS);
  let mode = answeredMode(session);
  if (!mode) {
    const { askThisComputer } = await import('./ask-this-computer');
    mode = await askThisComputer();
  }
  if (session.mode !== mode) await tellRelay(session, mode);
  await startIn(session, mode);
  window.penmossDesktop = appDesktop({
    session,
    browser: mode === 'kept' ? keptBrowserId() : null,
  });
}
