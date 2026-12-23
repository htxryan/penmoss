/**
 * Browser extension preferences and navigation helpers (PEN-257 T4, A1911).
 *
 * Stored in `chrome.storage.local` / `browser.storage.local` (falling back to `localStorage` in
 * unit tests) and broadcast over `BroadcastChannel('penmoss-extension')` so changing an option in
 * `options.html` updates an open side panel immediately.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  sendExtensionMessage,
  type ExtensionRuntimeLike,
} from '@penmoss/host-api/extension-messages';
import type { ExtensionBackend } from './backend';
import { extensionBroadcastHub } from './hub';
import { bestEffort } from '@penmoss/core/best-effort';

export type OpenNotesIn = 'mac-if-running' | 'browser-app' | 'extension-page';

export const OPEN_NOTES_IN_OPTIONS: readonly {
  readonly value: OpenNotesIn;
  readonly label: string;
}[] = [
  { value: 'mac-if-running', label: 'Mac App If Running' },
  { value: 'browser-app', label: 'Browser App' },
  { value: 'extension-page', label: 'Extension Page' },
];

export type PanelTabKind = 'today' | 'week' | 'note';

export interface DesignatedNote {
  readonly noteId: string;
  readonly sourceId: string | null;
}

export interface ExtensionPanelPrefs {
  readonly tab: PanelTabKind;
  readonly designated: DesignatedNote | null;
}

const KEY_OPEN_NOTES_IN = 'penmoss.ext.openNotesIn';
const KEY_PANEL_TAB = 'penmoss.ext.panelTab';
const KEY_DESIGNATED_NOTE = 'penmoss.ext.designatedNote';
const KEY_JOURNAL_NEW_TAB = 'penmoss.ext.journalNewTab';

interface StorageAreaLike {
  get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | readonly string[]): Promise<void>;
}

function browserStorage(): StorageAreaLike | null {
  const g = globalThis as {
    chrome?: { storage?: { local?: StorageAreaLike } };
    browser?: { storage?: { local?: StorageAreaLike } };
  };
  return g.browser?.storage?.local ?? g.chrome?.storage?.local ?? null;
}

function isOpenNotesIn(value: unknown): value is OpenNotesIn {
  return value === 'mac-if-running' || value === 'browser-app' || value === 'extension-page';
}

function isPanelTab(value: unknown): value is PanelTabKind {
  return value === 'today' || value === 'week' || value === 'note';
}

function parseDesignated(value: unknown): DesignatedNote | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw['noteId'] !== 'string' || !raw['noteId']) return null;
  return {
    noteId: raw['noteId'],
    sourceId: typeof raw['sourceId'] === 'string' && raw['sourceId'] ? raw['sourceId'] : null,
  };
}

function notifyPrefsChanged(): void {
  extensionBroadcastHub().post({ kind: 'prefs' });
}

async function readKey(key: string): Promise<unknown> {
  const area = browserStorage();
  if (area) {
    const found = await bestEffort(async () => {
      const result = await area.get(key);
      return key in result ? { value: result[key] } : undefined;
    });
    if (found) return found.value;
  }
  return bestEffort(() => {
    const raw = globalThis.localStorage?.getItem(key);
    return raw !== null && raw !== undefined ? (JSON.parse(raw) as unknown) : undefined;
  });
}

async function writeKey(key: string, value: unknown): Promise<void> {
  const area = browserStorage();
  if (area) {
    await bestEffort(async () => {
      if (value === null || value === undefined) await area.remove(key);
      else await area.set({ [key]: value });
    });
  }
  bestEffort(() => {
    if (value === null || value === undefined) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, JSON.stringify(value));
  });
  notifyPrefsChanged();
}

export async function readOpenNotesIn(): Promise<OpenNotesIn> {
  const raw = await readKey(KEY_OPEN_NOTES_IN);
  return isOpenNotesIn(raw) ? raw : 'mac-if-running';
}

export async function saveOpenNotesIn(value: OpenNotesIn): Promise<void> {
  await writeKey(KEY_OPEN_NOTES_IN, value);
}

export async function readPanelPrefs(): Promise<ExtensionPanelPrefs> {
  const [rawTab, rawDesignated] = await Promise.all([
    readKey(KEY_PANEL_TAB),
    readKey(KEY_DESIGNATED_NOTE),
  ]);
  const designated = parseDesignated(rawDesignated);
  const tab: PanelTabKind =
    isPanelTab(rawTab) && (rawTab !== 'note' || designated !== null) ? rawTab : 'today';
  return { tab, designated };
}

export async function savePanelTab(tab: PanelTabKind): Promise<void> {
  await writeKey(KEY_PANEL_TAB, tab);
}

export async function saveDesignatedNote(note: DesignatedNote | null): Promise<void> {
  await writeKey(KEY_DESIGNATED_NOTE, note);
}

/** Whether `Journal as New Tab` is enabled (off by default, PEN-261 T6). */
export async function readJournalNewTab(): Promise<boolean> {
  const raw = await readKey(KEY_JOURNAL_NEW_TAB);
  return raw === true;
}

export async function saveJournalNewTab(enabled: boolean): Promise<void> {
  await writeKey(KEY_JOURNAL_NEW_TAB, enabled);
}

/** Resolves an extension page URL (`options.html`, `note.html`, etc.). */
function extensionPageUrl(path: string): string {
  const g = globalThis as {
    chrome?: { runtime?: { getURL?(p: string): string } };
    browser?: { runtime?: { getURL?(p: string): string } };
  };
  const runtime = g.browser?.runtime ?? g.chrome?.runtime;
  if (runtime?.getURL) return runtime.getURL(path);
  return new URL(path, globalThis.location?.href ?? 'http://localhost/').toString();
}

/** Opens an extension HTML page in a new browser tab. */
export function openExtensionPage(path: string): void {
  const url = extensionPageUrl(path);
  window.open(url, '_blank', 'noopener');
}

/** The parts of the browser's extension API the popup and Options use themselves. */
interface PageBrowserApi {
  readonly runtime?: Partial<ExtensionRuntimeLike>;
  readonly sidePanel?: { open(options: { readonly windowId: number }): Promise<void> };
  readonly sidebarAction?: { open(): Promise<void> };
  readonly windows?: { getCurrent(): Promise<{ readonly id?: number }> };
  readonly commands?: {
    getAll(): Promise<ReadonlyArray<{ readonly name?: string; readonly shortcut?: string }>>;
  };
}

function pageBrowserApi(): PageBrowserApi | undefined {
  const g = globalThis as { chrome?: PageBrowserApi; browser?: PageBrowserApi };
  return g.browser ?? g.chrome;
}

/** The browser window this page is in, for `openExtensionSidePanel`: read before the click. */
export async function currentWindowId(): Promise<number | null> {
  const win = await pageBrowserApi()
    ?.windows?.getCurrent()
    .catch(() => null);
  return win?.id ?? null;
}

/**
 * Opens the browser's side panel (Firefox: sidebar); whether it did. Called straight from the
 * click, with the window already known: a browser opens it only while it is answering a click or
 * a key, and waiting for anything first (the window, the background worker) ends that.
 */
export async function openExtensionSidePanel(windowId: number | null): Promise<boolean> {
  const api = pageBrowserApi();
  const opening = api?.sidebarAction
    ? api.sidebarAction.open()
    : api?.sidePanel && windowId !== null
      ? api.sidePanel.open({ windowId })
      : null;
  if (opening) {
    return opening.then(
      () => true,
      () => false,
    );
  }
  if (!api?.runtime?.sendMessage) return false;
  const answer = await sendExtensionMessage(
    api.runtime as ExtensionRuntimeLike,
    'penmoss:openPanel',
  ).catch(() => null);
  return answer?.ok === true;
}

/** The extension's keys, by command, as the manifest suggests them away from a Mac. */
const SUGGESTED_KEYS = {
  'open-panel': 'Alt+Shift+K',
  _execute_action: 'Alt+Shift+Q',
  'clip-page': 'Alt+Shift+S',
} as const;

export type ExtensionCommand = keyof typeof SUGGESTED_KEYS;

/** Each command's keys as the browser has them now: changed, or not set as another took them. */
export function useExtensionKeys(): Readonly<Record<ExtensionCommand, string>> {
  const [keys, setKeys] = useState<Readonly<Record<ExtensionCommand, string>>>(SUGGESTED_KEYS);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void pageBrowserApi()
        ?.commands?.getAll()
        .then((all) => {
          if (!alive) return;
          const shortcut = (name: ExtensionCommand) =>
            all.find((command) => command.name === name)?.shortcut || 'Not Set';
          setKeys({
            'open-panel': shortcut('open-panel'),
            _execute_action: shortcut('_execute_action'),
            'clip-page': shortcut('clip-page'),
          });
        })
        .catch(() => undefined);
    read();
    // Changed on the browser's own page: read again on the way back.
    window.addEventListener('focus', read);
    return () => {
      alive = false;
      window.removeEventListener('focus', read);
    };
  }, []);
  return keys;
}

export interface OpenNoteResult {
  readonly destination: 'mac' | 'browser-app' | 'extension-page';
  readonly target: string;
}

/**
 * Opens `noteId` according to the user's `Open Notes In` preference (PEN-257 T4, A1911):
 * - `mac-if-running`: opens `penmoss://note/<id>` in Penmoss for Mac when the native host reports
 *   the Mac app is running; otherwise falls back to the relay's Browser App (if signed in) or the
 *   extension's full-tab `note.html`.
 * - `browser-app`: opens `<relayUrl>/app/notes/<id>` when a relay URL is configured; otherwise
 *   falls back to `note.html`.
 * - `extension-page`: opens `note.html?note=<id>` in a browser tab.
 */
export async function openNoteInPreferredHost(options: {
  readonly noteId: string;
  readonly sourceId?: string | null;
  readonly backend: ExtensionBackend;
  readonly preference: OpenNotesIn;
  readonly openUrl?: (url: string) => void;
}): Promise<OpenNoteResult> {
  const { noteId, sourceId, backend, preference } = options;
  const openUrl = options.openUrl ?? ((url: string) => void window.open(url, '_blank', 'noopener'));

  if (preference === 'mac-if-running' && backend.kind === 'mac' && backend.macAppRunning) {
    const deepLink = `penmoss://note/${encodeURIComponent(noteId)}`;
    const opened = (await backend.openInMac?.(deepLink)) === true;
    if (opened) return { destination: 'mac', target: deepLink };
  }

  if ((preference === 'browser-app' || preference === 'mac-if-running') && backend.relayUrl) {
    const base = backend.relayUrl.replace(/\/+$/, '');
    const url = `${base}/app/notes/${encodeURIComponent(noteId)}`;
    openUrl(url);
    return { destination: 'browser-app', target: url };
  }

  const query = new URLSearchParams({ note: noteId });
  if (sourceId) query.set('source', sourceId);
  const url = extensionPageUrl(`note.html?${query.toString()}`);
  openUrl(url);
  return { destination: 'extension-page', target: url };
}

/** React hook keeping the `Open Notes In` preference synced across extension pages. */
export function useOpenNotesIn(): readonly [OpenNotesIn, (next: OpenNotesIn) => void] {
  const [value, setValue] = useState<OpenNotesIn>('mac-if-running');

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void readOpenNotesIn().then((loaded) => {
        if (alive) setValue(loaded);
      });
    };
    refresh();
    const off = extensionBroadcastHub().subscribe('prefs', refresh);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const update = useCallback((next: OpenNotesIn) => {
    setValue(next);
    void saveOpenNotesIn(next);
  }, []);

  return [value, update] as const;
}

/** React hook keeping the side panel's active tab and designated note persisted across sessions. */
export function useExtensionPanelPrefs() {
  const [prefs, setPrefs] = useState<ExtensionPanelPrefs>({ tab: 'today', designated: null });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void readPanelPrefs().then((next) => {
      if (alive) {
        setPrefs(next);
        setLoaded(true);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  const selectTab = useCallback((tab: PanelTabKind) => {
    setPrefs((prev) => ({ ...prev, tab }));
    void savePanelTab(tab);
  }, []);

  const pickDesignated = useCallback((note: DesignatedNote) => {
    setPrefs({ tab: 'note', designated: note });
    void Promise.all([saveDesignatedNote(note), savePanelTab('note')]);
  }, []);

  return { prefs, loaded, selectTab, pickDesignated } as const;
}

/** React hook keeping the `Journal as New Tab` option synced across extension pages. */
export function useJournalNewTab(): readonly [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void readJournalNewTab().then((loaded) => {
        if (alive) setEnabled(loaded);
      });
    };
    refresh();
    const off = extensionBroadcastHub().subscribe('prefs', refresh);
    return () => {
      alive = false;
      off();
    };
  }, []);

  const update = useCallback((next: boolean) => {
    setEnabled(next);
    void saveJournalNewTab(next);
  }, []);

  return [enabled, update] as const;
}
