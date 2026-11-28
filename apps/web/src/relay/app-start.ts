/**
 * The app's start in a browser at a relay's `/app` (PEN-201, A1711), before anything renders:
 * who is signed in, from `/app/session`, then the relay's bridge (app-bridge.ts) as
 * `window.penmossDesktop`, and the relay's words for where notebooks are (host-words.ts).
 * Signed out, it goes to the relay's sign-in, which comes back here.
 */
import { RELAY_WORDS, setHostWords } from '../sources/host-words';
import { appDesktop, type AppSession } from './app-bridge';

/** This browser's id on the relay, kept in this browser (A1709). */
const BROWSER_KEY = 'penmoss.browserId';

function keptBrowserId(): string | null {
  try {
    const kept = window.localStorage.getItem(BROWSER_KEY);
    if (kept && /^[0-9a-f]{32}$/.test(kept)) return kept;
    const id = [...crypto.getRandomValues(new Uint8Array(16))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    window.localStorage.setItem(BROWSER_KEY, id);
    return id;
  } catch {
    return null;
  }
}

/** The sign-in, back to where the app is now. */
export function signInAgain(): Promise<never> {
  window.location.replace(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
  return new Promise<never>(() => undefined);
}

export async function startOnRelay(): Promise<void> {
  const response = await fetch('/app/session', { credentials: 'same-origin' }).catch(() => null);
  if (response?.status === 401) await signInAgain();
  const session = response?.ok ? ((await response.json()) as AppSession) : null;
  setHostWords(RELAY_WORDS);
  window.penmossDesktop = appDesktop({
    // Offline: the notebooks kept here open, and sync once the relay answers again.
    session: session ?? {
      login: '',
      csrf: '',
      relay: window.location.origin,
      version: 'offline',
      app: null,
    },
    browser: keptBrowserId(),
  });
}
