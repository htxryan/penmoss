import { aliasesOf } from '@penmoss/core/aliases';
import { Backlinks } from '@penmoss/ui/panels/Backlinks';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  hasTabs,
  isPlainLeftClick,
  isWindowClick,
  navigate,
  openIntent,
  openPath,
} from '../router';
import { openNoteWindow } from '../window/open';
import {
  cachedBacklinks,
  listKey,
  loadBacklinks,
  localLinked,
  othersKey,
  type Backlinks as BacklinksData,
} from './backlinks';
import { noteHref } from './directory';
import { useNoteList, useNotes } from './hooks';
import { useDirectory } from './directory-hooks';
import { displayTitle } from './list';

/** How long the list must be quiet before the panel asks again (never before its first look). */
const RELOAD_DELAY_MS = 800;

/**
 * The open note's backlinks (T16), from this device's index, reloaded when other notes change
 * (not while typing in this one) and when the window shows again (A861: no polling). Other
 * Macs' edits reach the list when their notebook's sync pulls them in. They show at once
 * (PEN-337): the linked mentions come from the link index in memory, and what was shown for the
 * note last time stands while the unlinked mentions are looked for again.
 */
export function BacklinksPanel({ noteId }: { noteId: string }) {
  const notes = useNotes();
  const directory = useDirectory();
  const list = useNoteList();
  const [loaded, setLoaded] = useState<{ id: string; data: BacklinksData } | null>(null);
  const [tick, setTick] = useState(0);

  const own = list.find((entry) => entry.id === noteId);
  const title = own ? displayTitle(own.title) : '';
  // Its other names (PEN-365): a mention of any is an unlinked mention.
  const aliases = aliasesOf(own?.properties);
  const aliasKey = aliases.join('\u0000');
  // Other notes' titles and edit times (this note's typing changes neither).
  const others = useMemo(() => othersKey(list, noteId), [list, noteId]);
  // Linked mentions need no read of the store: at once, and as other notes change.
  const linked = useMemo(
    () => localLinked(notes.localLinks(), noteId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `others` is when the links change.
    [notes, noteId, others],
  );
  const data = loaded?.id === noteId ? loaded.data : cachedBacklinks(noteId);

  useEffect(() => {
    const again = () => {
      if (!document.hidden) setTick((value) => value + 1);
    };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, []);

  // The first look is at once; a look after other notes change waits for them to settle.
  const looked = useRef<string | null>(null);
  useEffect(() => {
    let current = true;
    const first = looked.current !== noteId;
    looked.current = noteId;
    const look = () =>
      loadBacklinks(notes, noteId, title, listKey(list), aliases).then(
        (found) => {
          if (current) setLoaded({ id: noteId, data: found });
        },
        (error: unknown) => console.warn('[backlinks] could not load', error),
      );
    const timer = first ? null : setTimeout(() => void look(), RELOAD_DELAY_MS);
    if (first) void look();
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `others` stands for the list.
  }, [notes, noteId, title, aliasKey, others, tick]);

  const onOpen = (id: string, event: MouseEvent<HTMLAnchorElement>) => {
    if (isWindowClick(event)) {
      // ⌥-click: in a new window (T45, A710), not the browser's download.
      event.preventDefault();
      openNoteWindow(id);
      return;
    }
    // ⌘-click or ⇧⌘-click: a new tab (PEN-140, A1498).
    const intent = openIntent(event);
    if ((intent === 'background' || intent === 'foreground') && hasTabs()) {
      event.preventDefault();
      openPath(noteHref(id), intent);
      return;
    }
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    navigate(noteHref(id));
  };

  return (
    <Backlinks
      noteId={noteId}
      linked={linked}
      unlinked={data?.unlinked ?? []}
      unlinkedLoading={data === null}
      titleOf={(id) => directory.title(id)}
      hrefOf={(id) => noteHref(id)}
      onOpen={onOpen}
      headless
    />
  );
}
