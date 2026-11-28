/**
 * This browser, for the app at a relay's `/app` (PEN-202, A1712): whether it keeps the notebooks
 * (My Computer) or nothing past the tab (Shared Computer), and Sign Out.
 *
 * - **Kept**: the notebooks in IndexedDB and the choices in localStorage, as the app keeps them
 *   anywhere; the relay's session lasts 30 days, renewed by each visit.
 * - **Shared**: the same code, over an IndexedDB in memory (fake-indexeddb, the one the tests
 *   use) and sessionStorage in place of localStorage, so nothing outlives the tab; edits push at
 *   once, the session lasts 5 minutes without the page, and a minute after the tab goes.
 */
import { addressOf } from '../address';
import type { AppSession } from './app-bridge';

export type BrowserMode = 'kept' | 'shared';

/** This browser's id on the relay, while it keeps its notebooks (A1709). */
const BROWSER_KEY = 'penmoss.browserId';
/** A shared computer's answer, for a reload of the same tab. */
const SHARED_KEY = 'penmoss.sharedComputer';

let current: { session: AppSession; mode: BrowserMode } | null = null;
/** What saves and pushes this window's notebooks before it goes (main's `onBeforeClose`). */
const saves = new Set<(reason: 'close' | 'flush') => Promise<void>>();

/** The session and mode the app started with; null outside a relay's `/app`. */
export const thisBrowser = () => current;

export function keepSaving(save: (reason: 'close' | 'flush') => Promise<void>): () => void {
  saves.add(save);
  return () => saves.delete(save);
}

/** Everything typed stored, and pushed as far as it goes. */
async function saveEverything(): Promise<void> {
  await Promise.all([...saves].map((save) => save('close').catch(() => undefined)));
}

/** This browser's id, kept in it; made the first time. */
export function keptBrowserId(): string | null {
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

/** The mode a tab already answered: the relay's, or a shared tab's own across a reload. */
export function answeredMode(session: AppSession): BrowserMode | null {
  if (session.mode) return session.mode;
  try {
    return window.sessionStorage.getItem(SHARED_KEY) === '1' ? 'shared' : null;
  } catch {
    return null;
  }
}

/** Tells the relay the answer; the session's lifetime follows it. */
export async function tellRelay(session: AppSession, mode: BrowserMode): Promise<void> {
  await fetch('/app/session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-penmoss-csrf': session.csrf },
    body: JSON.stringify({ mode }),
  }).catch(() => null);
}

/**
 * Starts this tab in `mode`, before anything opens a store. Shared: an IndexedDB in memory and
 * sessionStorage for localStorage; the session kept alive while the page is open, and told when
 * the tab goes.
 */
export async function startIn(session: AppSession, mode: BrowserMode): Promise<void> {
  current = { session, mode };
  if (mode === 'kept') return;
  try {
    window.sessionStorage.setItem(SHARED_KEY, '1');
  } catch {
    // Without sessionStorage a reload asks again.
  }
  const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
  Object.defineProperty(globalThis, 'indexedDB', { value: indexedDB, configurable: true });
  Object.defineProperty(globalThis, 'IDBKeyRange', { value: IDBKeyRange, configurable: true });
  Object.defineProperty(window, 'localStorage', {
    value: window.sessionStorage,
    configurable: true,
  });
  // Each visit renews the session for 5 minutes; a tab that goes leaves it a minute.
  setInterval(() => {
    void fetch('/app/session', { credentials: 'same-origin' }).then((answer) => {
      if (answer.status === 401) window.location.assign(addressOf('/'));
    });
  }, 60_000);
  window.addEventListener('pagehide', () => {
    navigator.sendBeacon('/app/session/away', session.csrf);
  });
}

/**
 * Asks before the tab goes while an edit is still on its way to GitHub (a shared computer, which
 * keeps nothing): the browser's own Leave Site? question.
 */
export function guardLeaving(pending: () => boolean): void {
  if (current?.mode !== 'shared') return;
  window.addEventListener('beforeunload', (event) => {
    if (pending()) event.preventDefault();
  });
}

/** Every IndexedDB database of this origin's: the notebooks' stores and engines. */
async function forgetStores(): Promise<void> {
  const listed = await indexedDB.databases?.().catch(() => []);
  await Promise.all(
    (listed ?? []).map(
      ({ name }) =>
        new Promise<void>((resolve) => {
          if (!name) return resolve();
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = () => resolve();
          request.onerror = () => resolve();
          request.onblocked = () => resolve();
        }),
    ),
  );
}

function forgetChoices(): void {
  try {
    window.localStorage.clear();
    window.sessionStorage.clear();
  } catch {
    // Nothing kept.
  }
}

/**
 * Stops keeping the notebooks here (Keep Notebooks Here off): pushed, forgotten, and the tab
 * starts again as a shared computer's.
 */
export async function stopKeeping(): Promise<void> {
  if (!current) return;
  await saveEverything();
  await tellRelay(current.session, 'shared');
  await forgetStores();
  forgetChoices();
  window.sessionStorage.setItem(SHARED_KEY, '1');
  window.location.reload();
}

/** Starts keeping the notebooks here: the tab starts again as the owner's own computer's. */
export async function startKeeping(): Promise<void> {
  if (!current) return;
  await saveEverything();
  await tellRelay(current.session, 'kept');
  try {
    window.sessionStorage.removeItem(SHARED_KEY);
  } catch {
    // The relay's answer decides.
  }
  window.location.reload();
}

/** Sign Out…: pushed, then the relay forgets the session and this browser's writers, then this browser forgets everything. */
export async function signOut(): Promise<void> {
  if (!current) return;
  const browser = current.mode === 'kept' ? keptBrowserId() : null;
  await saveEverything();
  await fetch('/app/sign-out', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', 'x-penmoss-csrf': current.session.csrf },
    body: JSON.stringify({ browser }),
  }).catch(() => null);
  await forgetStores();
  forgetChoices();
  window.location.assign('/');
}
