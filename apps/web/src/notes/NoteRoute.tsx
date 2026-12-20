import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { linkHandler } from '../router';
import { AppBar } from '../shell/AppBar';
import { TitleBarLead } from '../shell/title-lead';
import { useAllSources } from '../sources/hooks';
import { useNotes } from './hooks';
import { BaseRoute } from '../bases/BaseRoute';
import { NoteView } from './NoteView';
import { isPluginKind } from '@penmoss/model/item';
import { PluginItemRoute } from '../plugins/PluginItemRoute';

/** Tracks whether any open git notebook is currently starting or syncing (PEN-351). */
function useAnySyncing(): boolean {
  const { all } = useAllSources();
  const subscribe = useCallback(
    (onChange: () => void) => {
      const offs = all.map((source) => source.feed.subscribe(onChange));
      return () => offs.forEach((off) => off());
    },
    [all],
  );
  const snapshot = useCallback(
    () =>
      all.some((source) => {
        const phase = source.feed.status.phase;
        return phase === 'starting' || phase === 'syncing';
      }),
    [all],
  );
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/**
 * A note's page, once the id is known to be a note (B12): a mistyped or stale
 * link, or a note deleted for good, says so instead of making an empty note.
 * While any notebook is still doing its initial sync (or a one-shot pull-on-miss
 * after landing on an unknown id, PEN-351), keep showing "Opening the note…"
 * instead of flashing Note Not Found.
 */
export function NoteRoute(
  props: ComponentProps<typeof NoteView> & { readonly fragment?: string | null },
) {
  const { id, fragment = null } = props;
  const notes = useNotes();
  const { all } = useAllSources();
  const lead = useContext(TitleBarLead);
  const knows = () => notes.knows(id);
  const known = useSyncExternalStore(notes.subscribe, knows, knows);
  const kindOf = () => notes.kindOf(id);
  const kind = useSyncExternalStore(notes.subscribe, kindOf, kindOf);
  const syncing = useAnySyncing();
  const pulledRef = useRef<Set<string>>(new Set());

  // Pull-on-miss (PEN-351): if the note isn't in local storage yet, trigger one eager sync across
  // synced notebooks before declaring Note Not Found.
  useEffect(() => {
    if (known !== false || syncing || pulledRef.current.has(id)) return;
    pulledRef.current.add(id);
    for (const source of all) {
      if (source.feed.status.phase === 'synced') source.syncNow();
    }
  }, [all, id, known, syncing]);

  // Beside the rail, Back and Forward are in the note's title bar (PEN-135 item 6): the bar
  // shows with them while the note opens, and when there is none.
  const bar = lead ? (
    <header className="note-top">
      <div className="note-top-lead" data-testid="note-top-lead">
        {lead}
      </div>
    </header>
  ) : null;
  if (known === null || (!known && syncing)) {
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
  // A plugin's item opens in its plugin's viewer, or says its plugin is off (PEN-296).
  if (kind && isPluginKind(kind))
    return <PluginItemRoute id={id} kind={kind} fragment={fragment} />;
  return <NoteView {...props} heading={props.heading ?? fragment} />;
}
