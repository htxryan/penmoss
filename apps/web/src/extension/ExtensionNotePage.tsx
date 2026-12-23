/**
 * Full-tab note page for the browser extension (`note.html?note=<id>`, PEN-257 T4, A1911).
 *
 * Used when `Open Notes In` is set to Extension Page (or as fallback when neither Penmoss for
 * Mac nor a relay Browser App is available).
 */
import { isPluginKind } from '@penmoss/model/item';
import { Icon } from '@penmoss/ui/icons';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { record } from '../analytics';
import { NoteView, useNotes } from '../notes';
import { SourceScope, useSourcesState } from '../sources';
import { openExtensionPage, openNoteInPreferredHost, useOpenNotesIn } from './prefs';
import { currentExtensionBackend } from './start';
import { ExtensionEmpty, ExtensionLoading } from './ExtensionEmpty';
import './extension-panel.css';

function ExtensionNoteBody({
  noteId,
  onOpenExternal,
}: {
  readonly noteId: string;
  readonly onOpenExternal: () => void;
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
    return <ExtensionLoading>Opening note…</ExtensionLoading>;
  }
  if (!known) {
    return (
      <ExtensionEmpty icon="file" title="Note Not Found" testId="extension-note-missing">
        No note matches this address in your connected notebooks.
      </ExtensionEmpty>
    );
  }
  if (kind === 'base' || (kind && isPluginKind(kind))) {
    const label = kind === 'base' ? 'Base' : 'Page';
    return (
      <ExtensionEmpty
        icon={kind === 'base' ? 'base' : 'file'}
        title={`Open ${label} in Penmoss`}
        testId="extension-note-handoff"
        action={
          <button
            type="button"
            className="btn primary"
            data-ui="item"
            data-event="extension.note.open-in-penmoss"
            onClick={onOpenExternal}
          >
            Open in Penmoss
          </button>
        }
      >
        {label === 'Base'
          ? 'Bases open in the Penmoss app rather than the extension tab.'
          : 'Pages open in the Penmoss app rather than the extension tab.'}
      </ExtensionEmpty>
    );
  }
  return <NoteView key={noteId} id={noteId} />;
}

export function ExtensionNotePage() {
  const sourcesState = useSourcesState();
  const backend = currentExtensionBackend();
  const [openNotesIn] = useOpenNotesIn();

  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const [noteId, setNoteId] = useState(() => params.get('note') ?? '');
  const requestedSource = params.get('source');

  useEffect(() => {
    record('screen', 'extension-note');
    const onOpenNote = (event: Event) => {
      const next = (event as CustomEvent<unknown>).detail;
      if (typeof next === 'string' && next) {
        setNoteId(next);
        const url = new URL(window.location.href);
        url.searchParams.set('note', next);
        window.history.replaceState(null, '', url.toString());
      }
    };
    window.addEventListener('penmoss:extension-open-note', onOpenNote);
    return () => {
      window.removeEventListener('penmoss:extension-open-note', onOpenNote);
    };
  }, []);

  const source = useMemo(() => {
    if (requestedSource) {
      const match = sourcesState.all.find((s) => s.id === requestedSource);
      if (match) return match;
    }
    if (noteId) {
      const owner = sourcesState.all.find((s) => s.notes.knows(noteId) === true);
      if (owner) return owner;
    }
    return sourcesState.journal;
  }, [requestedSource, noteId, sourcesState.all, sourcesState.journal]);

  const handleOpenExternal = useCallback(() => {
    if (!noteId) return;
    const pref = openNotesIn === 'extension-page' ? 'mac-if-running' : openNotesIn;
    void openNoteInPreferredHost({
      noteId,
      sourceId: source.id,
      backend,
      preference: pref,
    });
  }, [noteId, source.id, backend, openNotesIn]);

  const canOpenExternal =
    Boolean(noteId) &&
    ((backend.kind === 'mac' && backend.macAppRunning) || Boolean(backend.relayUrl));

  return (
    <main className="ext-note-page" data-testid="extension-note-page">
      <header className="ext-note-page-bar">
        <span className="ext-note-page-brand">Penmoss</span>
        <div className="ext-note-page-actions">
          {canOpenExternal ? (
            <button
              type="button"
              className="btn quiet"
              data-ui="item"
              data-event="extension.note.open-in-penmoss"
              data-testid="extension-note-open-external"
              onClick={handleOpenExternal}
            >
              Open in Penmoss
            </button>
          ) : null}
          <button
            type="button"
            className="btn quiet icon-btn"
            aria-label="Options"
            title="Options"
            data-ui="item"
            data-event="extension.note.options"
            onClick={() => openExtensionPage('options.html')}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </header>
      <div className="ext-note-page-body">
        {sourcesState.all.length === 0 ? (
          <ExtensionEmpty icon="link" title="Not Connected">
            Connect Penmoss on your Mac or sign in to your relay in Options.
          </ExtensionEmpty>
        ) : !noteId ? (
          <ExtensionEmpty icon="file" title="No Note Selected">
            Open a note from the Penmoss side panel or Quick Capture.
          </ExtensionEmpty>
        ) : (
          <SourceScope source={source}>
            <ExtensionNoteBody noteId={noteId} onOpenExternal={handleOpenExternal} />
          </SourceScope>
        )}
      </div>
    </main>
  );
}
