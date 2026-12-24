// The shared styles before every module: a component's own stylesheet loads with it, so it comes
// after them and wins a tie, whichever part of the app first shows it.
import '@penmoss/ui/app/theme/defaults.css';
import './styles.css';
import '@penmoss/editor/styles.css';
import './notes/links.css';
import './search/search.css';
import './feedback/feedback.css';
import './theme/theme.css';
import './print/print.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { CaptureWindow } from './capture';
import { desktop, host } from '@penmoss/host-api';
import { startFieldUndo } from './field-undo';
import { startPrinting } from './print';
import { keepComposingKeys } from './text-field';
import { startContextMenu, startTitleBar } from './desktop';
import { NoteDirectory, type Notes, setTabNotes } from './notes';
import { featureOnIn, plugins } from './plugins';
import { openPeriodic } from './journal';
import { FirstRunGate } from './first-run';
import { GIT_STATUS_CHANNEL, JournalScope, Sources, SourcesProvider } from './sources';
import { errorRing, FeedbackContext, FeedbackService } from './feedback';
import { followKeyboard, installModalFocusTrap } from './shell';
import { PartBoundary } from './parts';
import { deviceStorage } from './device-pref';
import { installClickTracking, installTypedTracking } from './analytics';
import { installMainTabs, shownLayoutNotes } from './tabs';
import { hasTabs, isNoteWindowPath, navigate, openPath, startHistory } from './router';
import { openNoteWindow, setStoreBeforeNoteWindow, StorePuller, storeSync } from './window';
import { browserThemeEnvironment, ThemeContext, ThemeController, ThemeProvider } from './theme';
import { registeredNotes, type Workspace } from './workspace';
import { aiBridge, Describer, installDescriber } from './ai-descriptions';
import { guardLeaving } from './relay';
import { addressOf, appLocation, appPath } from './address';
import { blockSavesSettled } from './blocks';

/** How long a closing window waits for a block's Done to land in its note (PEN-296 T5). */
const BLOCK_SAVE_BEFORE_CLOSE_MS = 2_000;

// In a browser at a relay's /app (PEN-201): Is This Your Computer?, this browser's storage, and
// the relay's bridge, before anything opens a store or reads the bridge.
if (import.meta.env['VITE_PENMOSS_HOST'] === 'relay') {
  await (await import('./relay/app-start')).startOnRelay();
} else if (import.meta.env['VITE_PENMOSS_HOST'] === 'extension') {
  // When Journal as New Tab is off, `newtab-boot.js` redirects before first paint; skip booting.
  if (
    document.documentElement.dataset['penmossPage'] === 'newtab' &&
    document.documentElement.dataset['newtabReady'] !== '1'
  ) {
    await new Promise<void>(() => undefined);
  }
  await (await import('./extension/start')).startInExtension();
}

// Before anything renders: the theme this device last showed (T28); the notebook's choice
// replaces it once its workspace has been read.
const theme = new ThemeController(browserThemeEnvironment());
theme.start();

// Before every other listener of keys.
keepComposingKeys(window);
// ⌘Z in a text field is that field's, never the note's (A2049).
startFieldUndo(window);
// Tab stays inside an open modal dialog (T39).
installModalFocusTrap(document);
// The phone's formatting bar stays above an iPhone's keyboard (PEN-204).
followKeyboard();

// Tracked controls' clicks, by their `data-event` ids (PEN-137).
installClickTracking(document);
// The lengths typed into the fields the editor builds itself (PEN-177).
installTypedTracking(document);

// Back and Forward know where this window's history starts (a note window's, T45).
startHistory();

// The Mac app's compact title bar (T47, A722): room for the traffic lights from the first paint.
startTitleBar(document.documentElement);

const container = document.getElementById('root');
if (!container) {
  throw new Error('Missing #root element in index.html');
}

const bridge = desktop();
// In every window of the Mac app, Quick Capture's too: the right-click menu for text (A2050).
if (host(bridge).kind === 'mac') startContextMenu(bridge);
startPrinting(window, theme, bridge);
// The last errors, for Send feedback's context (T49, A791); in memory only.
errorRing.install(window);
// The capture window and note windows (T45) show no folder notice, so they leave one to the
// main window (A676).
const noteWindow = bridge?.window === 'note' || isNoteWindowPath(appPath());
// What another window stores shows here at once, offline too: a capture saved in the Mac app's
// capture window (T30), an edit in a note window (T45, A711).
const windows = storeSync(bridge);

// Wikilinks (T16): the registry as links see it, offline included; each source has its own.
const makeDirectory = (notes: Notes, workspace: Workspace, notebookId: string) => {
  type Snapshot = ReturnType<Workspace['getState']>['snapshot'];
  let cachedSnapshot: Snapshot | null = null;
  let foldersById = new Map<string, Snapshot['folders'][number]>();
  const index = () => {
    const snapshot = workspace.getState().snapshot;
    if (snapshot !== cachedSnapshot) {
      cachedSnapshot = snapshot;
      foldersById = new Map(snapshot.folders.map((folder) => [folder.id, folder]));
    }
    return { notesById: registeredNotes(snapshot), foldersById };
  };
  return new NoteDirectory({
    notes,
    // Bare keys link while Note Keys is on in this notebook (PEN-389).
    keysOn: () => featureOnIn('noteKeys', notebookId),
    subscribeKeys: plugins.subscribe,
    folderOf: (id) => index().notesById.get(id)?.folderId ?? null,
    folderName: (id) => index().foldersById.get(id)?.name ?? null,
    pathOf: (id) => index().notesById.get(id)?.path ?? null,
    register: (id, folderId) => workspace.registerNote(id, folderId),
    navigate: (path) => {
      if (host(bridge).capabilities.extensionPages) {
        const match = /^\/notes\/([^/?#]+)/.exec(path);
        if (match?.[1]) {
          window.dispatchEvent(
            new CustomEvent('penmoss:extension-open-note', {
              detail: decodeURIComponent(match[1]),
            }),
          );
          return;
        }
      }
      navigate(path);
    },
    // ⌘-click on a wikilink: a tab behind this one in the main window (PEN-140), else the
    // browser's own new tab.
    openTab: (path) => {
      if (hasTabs()) openPath(path, 'background');
      else window.open(addressOf(path), '_blank', 'noopener');
    },
    // ⌥-click (T45, A710).
    openWindow: (id, heading) => openNoteWindow(id, heading),
    // A link to a day no note has yet opens the journal's daily note (PEN-367).
    openDay: (date, where) =>
      void openPeriodic(
        notes,
        workspace,
        'daily',
        date,
        where === 'tab' ? { newTab: 'background' } : {},
      ),
  });
};

// Each git notebook on this Mac, side by side (T50, A862); the only kind (D48, A1030). The
// capture window lists them only (it never runs an engine; its captures reach the engine's
// window through the store, A822).
const sources = new Sources({
  git: bridge?.git ?? null,
  gitManage: bridge?.gitManage ?? null,
  gitOwnerChecks: bridge?.gitOwnerChecks ?? null,
  gitDeps: {
    directory: makeDirectory,
    bareKeys: (notebookId) => featureOnIn('noteKeys', notebookId),
    // The window that holds a notebook's lock runs its engine (A822): never the capture window.
    canHost: bridge?.window !== 'capture',
    // Nor does it show a list of notes (A2061).
    listed: bridge?.window !== 'capture',
    notices: !noteWindow,
    locks: typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null,
    channel:
      typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(GIT_STATUS_CHANNEL),
    log: (message, error) => console.warn(`[git] ${message}`, error ?? ''),
  },
  sync: windows,
  storage: deviceStorage(),
});
// Another window's stored records (`<notebook>/<id>`) go to their notebook; listen before
// loading so a capture saved while `sources.load()` runs is never missed.
let sourcesLoaded: Promise<unknown> = Promise.resolve();
const puller = new StorePuller(async (ids) => {
  await sourcesLoaded;
  await sources.storedElsewhere(ids);
});
windows.onChanged((ids) => puller.changed(ids));
sourcesLoaded = sources
  .load()
  .catch((error: unknown) => console.warn('[git] could not list', error));
await sourcesLoaded;
// A shared computer keeps nothing past the tab: closing it with an edit on its way asks (A1712).
guardLeaving(() => sources.getState().all.some((source) => source.feed.status.pending.length > 0));
// A closing window announces what it stored in its last moments.
window.addEventListener('pagehide', () => windows.flush());
// The Mac app closes a window only once its notes and folders are stored (T29), and each git
// notebook has synced once if it can (A825). Main asks for `flush` before the capture window
// reads the store or a title bar change: then nothing syncs (#174 review).
bridge?.onBeforeClose?.(async (reason) => {
  // The tabs as they are, for the next launch (A228, A626). As the window closes, the last
  // time: a main window opened while this one still pushes keeps its own (A1577).
  if (reason === 'close') tabs?.closeWindow();
  else tabs?.flush();
  // A block's Done still saving goes in its note first (PEN-296 T5): nothing drawn is lost.
  if (reason === 'close') await blockSavesSettled(BLOCK_SAVE_BEFORE_CLOSE_MS);
  await sources.store(reason);
  // The other windows hear this window's last writes before it goes (before `saved`).
  windows.flush();
});

// A note window reads its note from the store: this window's last keystrokes go there first,
// and the other windows hear of them (A1591).
if (bridge) {
  setStoreBeforeNoteWindow(async () => {
    await sources.store('flush');
    windows.flush();
  });
}

// Send feedback (T49): its outbox sends what waits, here and when back online. Its sync facts
// are the Journal notebook's (the app's own, A827).
const rootNotes = () => sources.getState().journal?.notes ?? null;
// Not in a browser or extension (PEN-20, PEN-254): no Send Feedback there, so no buttons show.
const feedback = !host(bridge).capabilities.feedback
  ? null
  : new FeedbackService({
      syncState: () => rootNotes()?.syncState() ?? { phase: 'syncing', pending: 0, detail: null },
      subscribeSync: (listener) => {
        let offNotes = rootNotes()?.subscribeSync(listener) ?? null;
        const offSources = sources.subscribe(() => {
          offNotes?.();
          offNotes = rootNotes()?.subscribeSync(listener) ?? null;
          listener();
        });
        return () => {
          offSources();
          offNotes?.();
        };
      },
    });
if (bridge?.window !== 'capture') feedback?.start(window);

const capture = bridge?.window === 'capture';
// AI Descriptions (PEN-161): one window describes changed notes on its own; any answers Describe
// Now. Never the capture window.
if (!capture) {
  installDescriber(
    new Describer({
      sources: () => sources.getState().all,
      subscribeSources: sources.subscribe,
      settings: () => sources.getState().journal?.workspace.settings() ?? {},
      bridge: aiBridge(),
      locks: typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : null,
    }),
  );
}
// The main window's note tabs (PEN-140, A1496): its history, restored from the last launch.
// A note window and the capture window have none (D37).
const tabs =
  noteWindow || capture
    ? null
    : installMainTabs({
        storage: deviceStorage(),
        location: appLocation(),
      });
// The kept editors favour the notes in tabs (A1500).
if (tabs) setTabNotes(() => shownLayoutNotes(tabs.getLayout()));
const extensionPage = host(bridge).capabilities.extensionPages
  ? (await import('./extension/start')).extensionPageKind()
  : null;
const ExtensionOptionsPage =
  extensionPage === 'options'
    ? (await import('./extension/ExtensionOptions')).ExtensionOptions
    : null;
const ExtensionGate =
  extensionPage && extensionPage !== 'options'
    ? (await import('./extension/ExtensionGate')).ExtensionGate
    : null;
const ExtensionPanelPage =
  extensionPage === 'panel' ? (await import('./extension/ExtensionPanel')).ExtensionPanel : null;
const ExtensionPopupPage =
  extensionPage === 'popup' ? (await import('./extension/ExtensionPopup')).ExtensionPopup : null;
const ExtensionNoteViewPage =
  extensionPage === 'note'
    ? (await import('./extension/ExtensionNotePage')).ExtensionNotePage
    : null;
const ExtensionNewTabPage =
  extensionPage === 'newtab' ? (await import('./extension/ExtensionNewTab')).ExtensionNewTab : null;

const extensionSurface = ExtensionPanelPage ? (
  <ExtensionPanelPage />
) : ExtensionPopupPage ? (
  <ExtensionPopupPage />
) : ExtensionNoteViewPage ? (
  <ExtensionNoteViewPage />
) : ExtensionNewTabPage ? (
  <ExtensionNewTabPage />
) : null;

createRoot(container).render(
  <StrictMode>
    <SourcesProvider sources={sources}>
      <FeedbackContext.Provider value={feedback}>
        {ExtensionOptionsPage ? (
          <ThemeContext.Provider value={theme}>
            <ExtensionOptionsPage />
          </ThemeContext.Provider>
        ) : ExtensionGate && extensionSurface ? (
          <ExtensionGate theme={theme}>{extensionSurface}</ExtensionGate>
        ) : (
          <FirstRunGate capture={capture}>
            <JournalScope>
              <ThemeProvider controller={theme}>
                <PartBoundary>{capture ? <CaptureWindow /> : <App />}</PartBoundary>
              </ThemeProvider>
            </JournalScope>
          </FirstRunGate>
        )}
      </FeedbackContext.Provider>
    </SourcesProvider>
  </StrictMode>,
);
