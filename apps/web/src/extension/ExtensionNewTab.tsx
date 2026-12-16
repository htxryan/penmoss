/**
 * Browser extension Journal as New Tab page (`newtab.html`, PEN-261 T6, A1913).
 *
 * Mounted only when **Journal as New Tab** is enabled (`newtab-boot.js` sets
 * `data-newtab-ready="1"` synchronously before first paint; when off, it hands over immediately to
 * the browser's native new tab page with zero visible flash). Renders Today's note in the real
 * `@penmoss/editor` (`NoteView`) with Quick Access beside it.
 */
import { displayTitle } from '@penmoss/core/titles';
import { isPluginKind } from '@penmoss/model/item';
import { Icon } from '@penmoss/ui/icons';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { record } from '../analytics/record';
import { openPeriodic, thisWeek, today } from '../journal/journal';
import { useNotes } from '../notes/hooks';
import { NoteView } from '../notes/NoteView';
import { useQuickAccessNotes } from '../notes/quick-access';
import { SourceScope } from '../sources/context';
import { useSourcesState } from '../sources/hooks';
import { useWorkspace } from '../workspace/hooks';
import { openExtensionPage, openNoteInPreferredHost, useOpenNotesIn } from './prefs';
import { currentExtensionBackend } from './start';
import './extension-panel.css';

type NewTabView =
  | { readonly kind: 'today' }
  | { readonly kind: 'week' }
  | { readonly kind: 'note'; readonly noteId: string };

function NewTabNoteBody({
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
      <div className="ext-empty">
        <h2>Note Not Found</h2>
        <p>Choose Today or a Quick Access note from the rail.</p>
      </div>
    );
  }
  if (kind === 'base' || (kind && isPluginKind(kind))) {
    const label = kind === 'base' ? 'Base' : 'Page';
    return (
      <div className="ext-panel-handoff">
        <h2>Open {label} in Penmoss</h2>
        <p>
          {label === 'Base'
            ? 'Bases open in Penmoss rather than the new tab page.'
            : 'Pages open in Penmoss rather than the new tab page.'}
        </p>
        <button
          type="button"
          className="btn primary"
          data-ui="item"
          data-event="extension.newtab.open-in-penmoss"
          onClick={onOpenInPenmoss}
        >
          Open in Penmoss
        </button>
      </div>
    );
  }
  return <NoteView key={noteId} id={noteId} />;
}

export function ExtensionNewTab() {
  const sourcesState = useSourcesState();
  const journalNotes = useNotes();
  const journalWorkspace = useWorkspace();
  const quickAccess = useQuickAccessNotes(true);
  const backend = currentExtensionBackend();
  const [openNotesIn] = useOpenNotesIn();

  const [view, setView] = useState<NewTabView>({ kind: 'today' });
  const [periodicId, setPeriodicId] = useState<string | null>(null);

  useEffect(() => {
    record('screen', 'extension-newtab');
    const onOpenNote = (event: Event) => {
      const id = (event as CustomEvent<unknown>).detail;
      if (typeof id === 'string' && id) setView({ kind: 'note', noteId: id });
    };
    window.addEventListener('penmoss:extension-open-note', onOpenNote);
    return () => {
      window.removeEventListener('penmoss:extension-open-note', onOpenNote);
    };
  }, []);

  useEffect(() => {
    if (view.kind !== 'today' && view.kind !== 'week') return;
    let alive = true;
    const settings = journalWorkspace.settings();
    const kind = view.kind === 'today' ? 'daily' : 'weekly';
    const period = view.kind === 'today' ? today(settings).toString() : thisWeek(settings);
    void openPeriodic(journalNotes, journalWorkspace, kind, period, { navigate: false }).then(
      (id) => {
        if (alive) setPeriodicId(id);
      },
    );
    return () => {
      alive = false;
    };
  }, [view.kind, journalNotes, journalWorkspace]);

  const activeNoteId = view.kind === 'note' ? view.noteId : periodicId;
  const activeSource = useMemo(() => {
    if (view.kind === 'note') {
      return (
        sourcesState.all.find((s) => s.notes.knows(view.noteId) === true) ?? sourcesState.journal
      );
    }
    return sourcesState.journal;
  }, [view, sourcesState.all, sourcesState.journal]);

  const handleOpenInPenmoss = useCallback(() => {
    if (!activeNoteId) return;
    void openNoteInPreferredHost({
      noteId: activeNoteId,
      sourceId: activeSource.id,
      backend,
      preference: openNotesIn,
    });
  }, [activeNoteId, activeSource.id, backend, openNotesIn]);

  return (
    <div className="ext-newtab" data-testid="extension-newtab">
      <main className="ext-newtab-main">
        {activeNoteId ? (
          <SourceScope source={activeSource}>
            <NewTabNoteBody noteId={activeNoteId} onOpenInPenmoss={handleOpenInPenmoss} />
          </SourceScope>
        ) : (
          <div className="ext-empty" role="status">
            <p>Opening Today’s Note…</p>
          </div>
        )}
      </main>

      <aside className="ext-newtab-rail" aria-label="Journal and Quick Access">
        <div className="ext-newtab-rail-head">
          <span className="ext-note-page-brand">Penmoss</span>
          <button
            type="button"
            className="btn quiet icon-btn"
            aria-label="Options"
            title="Options"
            data-ui="item"
            data-event="extension.newtab.options"
            data-testid="extension-newtab-options"
            onClick={() => openExtensionPage('options.html')}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>

        <nav className="ext-newtab-nav" aria-label="Journal">
          <button
            type="button"
            className="ext-picker-item"
            aria-current={view.kind === 'today' ? 'page' : undefined}
            data-ui="item"
            data-event="extension.newtab.today"
            data-testid="extension-newtab-today"
            onClick={() => setView({ kind: 'today' })}
          >
            Today
          </button>
          <button
            type="button"
            className="ext-picker-item"
            aria-current={view.kind === 'week' ? 'page' : undefined}
            data-ui="item"
            data-event="extension.newtab.week"
            data-testid="extension-newtab-week"
            onClick={() => setView({ kind: 'week' })}
          >
            This Week
          </button>
        </nav>

        <section
          className="ext-newtab-qa"
          aria-label="Quick Access"
          data-testid="extension-newtab-qa"
        >
          <div className="ext-picker-group">Quick Access</div>
          {quickAccess.length > 0 ? (
            <div className="ext-newtab-qa-list">
              {quickAccess.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  className="ext-picker-item"
                  aria-current={
                    view.kind === 'note' && view.noteId === note.id ? 'page' : undefined
                  }
                  data-ui="item"
                  data-event="extension.newtab.quick-access"
                  data-testid={`extension-newtab-qa-${note.id}`}
                  onClick={() => setView({ kind: 'note', noteId: note.id })}
                >
                  <span className="ext-picker-item-title">{displayTitle(note.title)}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="ext-picker-empty">Pin notes to Quick Access to reach them here.</p>
          )}
        </section>

        <div className="ext-newtab-rail-foot">
          <button
            type="button"
            className="btn quiet"
            data-ui="item"
            data-event="extension.newtab.open-in-penmoss"
            data-testid="extension-newtab-open"
            disabled={!activeNoteId}
            onClick={handleOpenInPenmoss}
          >
            Open in Penmoss
          </button>
        </div>
      </aside>
    </div>
  );
}
