/**
 * Browser extension Side Panel (PEN-257 T4, A1911).
 *
 * Switches between Today's Note, This Week's Note (both opened via `openPeriodic`), and a
 * designated note chosen via Choose Note… (Quick Access from `useQuickAccessNotes` plus instant
 * title/key filter), persisted across sessions. Edits with the real `NoteView` (`@penmoss/editor`),
 * hands off Bases and plugin items (Pages) to Open in Penmoss, and shows live backend + sync
 * status in the foot alongside Clip This Page and Open in Penmoss.
 */
import { displayTitle } from '@penmoss/core/titles';
import { isPluginKind } from '@penmoss/model/item';
import { Icon } from '@penmoss/ui/icons';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react';
import { record } from '../analytics/record';
import { openPeriodic, thisWeek, today } from '../journal/journal';
import { useNotes, useSyncState } from '../notes/hooks';
import type { NoteListEntry } from '../notes/list';
import { NoteView } from '../notes/NoteView';
import { useQuickAccessNotes } from '../notes/quick-access';
import { syncHint } from '../notes/sync-label';
import { SourceScope } from '../sources/context';
import { useSourcesState } from '../sources/hooks';
import type { Source } from '../sources/registry';
import { useWorkspace } from '../workspace/hooks';
import {
  openExtensionPage,
  openNoteInPreferredHost,
  useExtensionPanelPrefs,
  useOpenNotesIn,
} from './prefs';
import { currentExtensionBackend } from './start';
import './extension-panel.css';

interface PickerEntry {
  readonly id: string;
  readonly sourceId: string;
  readonly notebookName: string;
  readonly title: string;
  readonly key: string | undefined;
  readonly updatedAt: number;
}

function useAllSourceNotes(sources: readonly Source[]): readonly PickerEntry[] {
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = sources.map((source) => source.notes.subscribe(listener));
      return () => {
        for (const off of offs) off();
      };
    },
    [sources],
  );
  const lastLists = useRef<readonly (readonly NoteListEntry[])[]>([]);
  const lastResult = useRef<readonly PickerEntry[]>([]);
  const getSnapshot = useCallback((): readonly PickerEntry[] => {
    const current = sources.map((source) => source.notes.list());
    if (
      current.length === lastLists.current.length &&
      current.every((list, index) => list === lastLists.current[index])
    ) {
      return lastResult.current;
    }
    lastLists.current = current;
    const merged: PickerEntry[] = [];
    for (let i = 0; i < sources.length; i += 1) {
      const source = sources[i]!;
      const list = current[i] ?? [];
      for (const note of list) {
        merged.push({
          id: note.id,
          sourceId: source.id,
          notebookName: source.name,
          title: note.title,
          key: note.key,
          updatedAt: note.updatedAt,
        });
      }
    }
    merged.sort((a, b) => b.updatedAt - a.updatedAt);
    lastResult.current = merged;
    return merged;
  }, [sources]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function matchesFilter(entry: PickerEntry, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  if (entry.key && entry.key.toLowerCase().includes(q)) return true;
  if (displayTitle(entry.title).toLowerCase().includes(q)) return true;
  if (entry.notebookName.toLowerCase().includes(q)) return true;
  return false;
}

function syncShortLabel(
  phase: 'offline' | 'syncing' | 'synced' | 'stopped',
  pending: number,
): string {
  switch (phase) {
    case 'synced':
      return 'Synced';
    case 'syncing':
      return pending > 0 ? `Syncing ${pending}` : 'Syncing';
    case 'offline':
      return 'Offline';
    case 'stopped':
      return 'Sync Stopped';
  }
}

function PanelNoteSurface({
  noteId,
  onOpenInPenmoss,
}: {
  readonly noteId: string;
  readonly onOpenInPenmoss: () => void;
}) {
  const notes = useNotes();
  const known = useSyncExternalStore(
    notes.subscribe,
    () => notes.knows(noteId),
    () => notes.knows(noteId),
  );
  const kind = useSyncExternalStore(
    notes.subscribe,
    () => notes.kindOf(noteId),
    () => notes.kindOf(noteId),
  );

  if (known === null) {
    return (
      <div className="ext-empty" role="status">
        <p>Opening note…</p>
      </div>
    );
  }
  if (!known) {
    return (
      <div className="ext-empty" data-testid="extension-panel-missing">
        <h2>Note Not Found</h2>
        <p>Choose another note from the bar above.</p>
      </div>
    );
  }
  if (kind === 'base' || (kind && isPluginKind(kind))) {
    const label = kind === 'base' ? 'Base' : 'Page';
    return (
      <div className="ext-panel-handoff" data-testid="extension-panel-handoff">
        <h2>Open {label} in Penmoss</h2>
        <p>
          {label === 'Base'
            ? 'Bases open in Penmoss rather than the browser side panel.'
            : 'Pages open in Penmoss rather than the browser side panel.'}
        </p>
        <button
          type="button"
          className="btn primary"
          data-ui="item"
          data-event="extension.panel.handoff.open"
          data-testid="extension-panel-handoff-open"
          onClick={onOpenInPenmoss}
        >
          Open in Penmoss
        </button>
      </div>
    );
  }
  return <NoteView key={noteId} id={noteId} />;
}

export function ExtensionPanel() {
  const backend = currentExtensionBackend();
  const sourcesState = useSourcesState();
  const journalNotes = useNotes();
  const journalWorkspace = useWorkspace();
  const syncState = useSyncState();
  const quickAccess = useQuickAccessNotes(true);
  const allNotes = useAllSourceNotes(sourcesState.all);
  const { prefs, loaded, selectTab, pickDesignated } = useExtensionPanelPrefs();
  const [openNotesIn] = useOpenNotesIn();
  const [, setBackendTick] = useState(0);

  const [periodicId, setPeriodicId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filterText, setFilterText] = useState('');
  const chooseBtnRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    record('screen', 'extension-panel');
    const unsub = backend.onChange?.(() => setBackendTick((t) => t + 1));
    const onOpenNote = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id === 'string' && id) {
        pickDesignated({ noteId: id, sourceId: null });
      }
    };
    window.addEventListener('penmoss:extension-open-note', onOpenNote);
    return () => {
      unsub?.();
      window.removeEventListener('penmoss:extension-open-note', onOpenNote);
    };
  }, [backend, pickDesignated]);

  useEffect(() => {
    if (!loaded || sourcesState.all.length === 0) return;
    if (prefs.tab !== 'today' && prefs.tab !== 'week') return;
    let alive = true;
    const settings = journalWorkspace.settings();
    const kind = prefs.tab === 'today' ? 'daily' : 'weekly';
    const period = prefs.tab === 'today' ? today(settings).toString() : thisWeek(settings);
    void openPeriodic(journalNotes, journalWorkspace, kind, period, { navigate: false }).then(
      (id) => {
        if (alive) setPeriodicId(id);
      },
    );
    return () => {
      alive = false;
    };
  }, [loaded, prefs.tab, journalNotes, journalWorkspace, sourcesState.all.length]);

  useEffect(() => {
    if (pickerOpen) {
      searchInputRef.current?.focus();
    }
  }, [pickerOpen]);

  const closePicker = useCallback((returnFocus = false) => {
    setPickerOpen(false);
    setFilterText('');
    if (returnFocus) chooseBtnRef.current?.focus();
  }, []);

  const designatedEntry = useMemo(() => {
    if (!prefs.designated) return null;
    return allNotes.find((entry) => entry.id === prefs.designated!.noteId) ?? null;
  }, [allNotes, prefs.designated]);

  const designatedSource = useMemo(() => {
    if (!prefs.designated) return sourcesState.journal;
    if (prefs.designated.sourceId) {
      const byId = sourcesState.all.find((s) => s.id === prefs.designated!.sourceId);
      if (byId) return byId;
    }
    return (
      sourcesState.all.find((s) => s.notes.knows(prefs.designated!.noteId) === true) ??
      sourcesState.journal
    );
  }, [prefs.designated, sourcesState.all, sourcesState.journal]);

  const activeNoteId = prefs.tab === 'note' ? (prefs.designated?.noteId ?? null) : periodicId;
  const activeSource = prefs.tab === 'note' ? designatedSource : sourcesState.journal;
  const multiNotebook = sourcesState.all.length > 1;

  const trimmedQuery = filterText.trim();
  const byId = useMemo(() => new Map(allNotes.map((entry) => [entry.id, entry])), [allNotes]);
  const quickEntries = useMemo(() => {
    const list: PickerEntry[] = [];
    for (const qa of quickAccess) {
      const entry = byId.get(qa.id);
      if (entry && matchesFilter(entry, trimmedQuery)) list.push(entry);
    }
    return list;
  }, [quickAccess, byId, trimmedQuery]);

  const quickIds = useMemo(() => new Set(quickEntries.map((e) => e.id)), [quickEntries]);
  const otherEntries = useMemo(
    () =>
      allNotes
        .filter((entry) => !quickIds.has(entry.id) && matchesFilter(entry, trimmedQuery))
        .slice(0, 50),
    [allNotes, quickIds, trimmedQuery],
  );

  const handleOpenInPenmoss = useCallback(() => {
    if (!activeNoteId) return;
    void openNoteInPreferredHost({
      noteId: activeNoteId,
      sourceId: activeSource.id,
      backend,
      preference: openNotesIn,
    });
  }, [activeNoteId, activeSource.id, backend, openNotesIn]);

  const handleClipThisPage = useCallback(() => {
    openExtensionPage('popup.html?clip=1');
  }, []);

  const handlePickerKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closePicker(true);
    }
  };

  if (sourcesState.all.length === 0) {
    return (
      <main className="ext-panel" data-testid="extension-panel">
        <div className="ext-empty" data-testid="extension-panel-disconnected">
          <h1>Not Connected</h1>
          <p>
            Connect Penmoss on your Mac or sign in to your relay in Options to edit your notes in
            the side panel.
          </p>
          <button
            type="button"
            className="btn primary"
            data-ui="item"
            data-event="extension.panel.options"
            data-testid="extension-panel-open-options"
            onClick={() => openExtensionPage('options.html')}
          >
            Open Options…
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="ext-panel" data-testid="extension-panel">
      <header className="ext-panel-bar" aria-label="Panel Switcher">
        <div className="ext-panel-tabs">
          <button
            type="button"
            className="ext-panel-tab"
            aria-pressed={prefs.tab === 'today'}
            data-ui="item"
            data-event="extension.panel.tab.today"
            data-testid="extension-tab-today"
            onClick={() => {
              closePicker();
              selectTab('today');
            }}
          >
            Today
          </button>
          <button
            type="button"
            className="ext-panel-tab"
            aria-pressed={prefs.tab === 'week'}
            data-ui="item"
            data-event="extension.panel.tab.week"
            data-testid="extension-tab-week"
            onClick={() => {
              closePicker();
              selectTab('week');
            }}
          >
            This Week
          </button>
          {prefs.designated ? (
            <button
              type="button"
              className="ext-panel-tab"
              aria-pressed={prefs.tab === 'note'}
              data-ui="item"
              data-event="extension.panel.tab.note"
              data-testid="extension-tab-designated"
              title={designatedEntry ? displayTitle(designatedEntry.title) : 'Pinned Note'}
              onClick={() => {
                closePicker();
                selectTab('note');
              }}
            >
              <span className="ext-panel-tab-label">
                {designatedEntry ? displayTitle(designatedEntry.title) : 'Chosen Note'}
              </span>
            </button>
          ) : null}
        </div>
        <button
          ref={chooseBtnRef}
          type="button"
          className="btn quiet ext-panel-choose-btn"
          aria-expanded={pickerOpen}
          aria-haspopup="dialog"
          data-ui="item"
          data-event="extension.panel.choose-note"
          data-testid="extension-choose-note"
          onClick={() => setPickerOpen((open) => !open)}
        >
          Choose Note…
        </button>

        {pickerOpen ? (
          <div
            className="ext-picker-popover"
            role="dialog"
            aria-label="Choose Note"
            data-testid="extension-note-picker"
            onKeyDown={handlePickerKeyDown}
          >
            <div className="ext-picker-search-wrap">
              <input
                ref={searchInputRef}
                type="search"
                className="input ext-picker-search"
                placeholder="Filter by title or key…"
                aria-label="Filter Notes"
                data-testid="extension-note-filter"
                value={filterText}
                onChange={(event) => setFilterText(event.target.value)}
              />
            </div>
            <div className="ext-picker-list">
              {quickEntries.length > 0 ? (
                <>
                  <div className="ext-picker-group">Quick Access</div>
                  {quickEntries.map((entry) => (
                    <button
                      key={`qa-${entry.sourceId}-${entry.id}`}
                      type="button"
                      className="ext-picker-item"
                      data-ui="item"
                      data-event="extension.panel.choose-note.pick"
                      data-testid={`extension-picker-qa-${entry.id}`}
                      onClick={() => {
                        pickDesignated({ noteId: entry.id, sourceId: entry.sourceId });
                        closePicker();
                      }}
                    >
                      <span className="ext-picker-item-main">
                        {entry.key ? (
                          <span className="ext-picker-item-key">{entry.key}</span>
                        ) : null}
                        <span className="ext-picker-item-title">{displayTitle(entry.title)}</span>
                      </span>
                      {multiNotebook ? (
                        <span className="ext-picker-item-notebook">{entry.notebookName}</span>
                      ) : null}
                    </button>
                  ))}
                </>
              ) : null}

              {otherEntries.length > 0 ? (
                <>
                  <div className="ext-picker-group">
                    {quickEntries.length > 0 ? 'All Notes' : 'Notes'}
                  </div>
                  {otherEntries.map((entry) => (
                    <button
                      key={`${entry.sourceId}-${entry.id}`}
                      type="button"
                      className="ext-picker-item"
                      data-ui="item"
                      data-event="extension.panel.choose-note.pick"
                      data-testid={`extension-picker-note-${entry.id}`}
                      onClick={() => {
                        pickDesignated({ noteId: entry.id, sourceId: entry.sourceId });
                        closePicker();
                      }}
                    >
                      <span className="ext-picker-item-main">
                        {entry.key ? (
                          <span className="ext-picker-item-key">{entry.key}</span>
                        ) : null}
                        <span className="ext-picker-item-title">{displayTitle(entry.title)}</span>
                      </span>
                      {multiNotebook ? (
                        <span className="ext-picker-item-notebook">{entry.notebookName}</span>
                      ) : null}
                    </button>
                  ))}
                </>
              ) : null}

              {quickEntries.length === 0 && otherEntries.length === 0 ? (
                <p className="ext-picker-empty" data-testid="extension-picker-empty">
                  No matching notes.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      <div className="ext-panel-body">
        {activeNoteId ? (
          <SourceScope source={activeSource}>
            <PanelNoteSurface noteId={activeNoteId} onOpenInPenmoss={handleOpenInPenmoss} />
          </SourceScope>
        ) : (
          <div className="ext-empty" role="status">
            <p>Loading note…</p>
          </div>
        )}
      </div>

      <footer className="ext-panel-foot" data-testid="extension-panel-foot">
        <div className="ext-panel-status" title={syncHint(syncState)}>
          <span className="ext-status-dot" data-phase={syncState.phase} aria-hidden="true" />
          <span className="ext-panel-status-text" data-testid="extension-panel-status">
            {backend.label} · {syncShortLabel(syncState.phase, syncState.pending)}
          </span>
        </div>
        <div className="ext-panel-actions">
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="extension.panel.clip"
            data-testid="extension-panel-clip"
            onClick={handleClipThisPage}
          >
            Clip This Page
          </button>
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="extension.panel.open-in-penmoss"
            data-testid="extension-panel-open"
            disabled={!activeNoteId}
            onClick={handleOpenInPenmoss}
          >
            Open in Penmoss
          </button>
          <button
            type="button"
            className="btn quiet icon-btn"
            aria-label="Options"
            title="Options"
            data-ui="item"
            data-event="extension.panel.options"
            data-testid="extension-panel-options"
            onClick={() => openExtensionPage('options.html')}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </footer>
    </main>
  );
}
