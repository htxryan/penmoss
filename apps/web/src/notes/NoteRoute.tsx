import { useContext, useSyncExternalStore, type ComponentProps } from 'react';
import { linkHandler } from '../router';
import { AppBar } from '../shell/AppBar';
import { TitleBarLead } from '../shell/title-lead';
import { useNotes } from './hooks';
import { BaseRoute } from '../bases/BaseRoute';
import { NoteView } from './NoteView';
import { isPluginKind } from '@penmoss/model/item';
import { PluginItemRoute } from '../plugins/PluginItemRoute';

/**
 * A note's page, once the id is known to be a note (B12): a mistyped or stale
 * link, or a note deleted for good, says so instead of making an empty note.
 * The main window and a note window (T45) show notes through it.
 */
export function NoteRoute(props: ComponentProps<typeof NoteView>) {
  const { id } = props;
  const notes = useNotes();
  const lead = useContext(TitleBarLead);
  const knows = () => notes.knows(id);
  const known = useSyncExternalStore(notes.subscribe, knows, knows);
  const kindOf = () => notes.kindOf(id);
  const kind = useSyncExternalStore(notes.subscribe, kindOf, kindOf);
  // Beside the rail, Back and Forward are in the note's title bar (PEN-135 item 6): the bar
  // shows with them while the note opens, and when there is none.
  const bar = lead ? (
    <header className="note-top">
      <div className="note-top-lead" data-testid="note-top-lead">
        {lead}
      </div>
    </header>
  ) : null;
  if (known === null) {
    return (
      <>
        {bar}
        <p className="graph-loading" role="status">
          <span className="spinner" aria-hidden="true" />
          Opening the note…
        </p>
      </>
    );
  }
  if (!known) {
    return (
      <>
        <AppBar title="Penmoss" brand />
        {bar}
        <div className="empty-state" data-testid="note-not-found">
          <h2>Note Not Found</h2>
          <p>
            No note has this address: it may have been deleted for good, or the link is mistyped.{' '}
            <a href="/" data-command="app.home" onClick={linkHandler('/')}>
              Back to Your Notes
            </a>
          </p>
        </div>
      </>
    );
  }
  // A base opens as a base (PEN-27), in the same tab, window and notebook a note would.
  if (kind === 'base') return <BaseRoute id={id} />;
  // A plug-in's item opens in its plug-in's viewer, or says its plug-in is off (PEN-296).
  if (kind && isPluginKind(kind)) return <PluginItemRoute id={id} kind={kind} />;
  return <NoteView {...props} />;
}
