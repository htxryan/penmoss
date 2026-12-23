import { aliasesOf } from '@penmoss/core/aliases';
import {
  linkMentions,
  MentionNames,
  outgoingOf,
  pointLinks,
  type MentionMatcher,
  type MentionTarget,
  type Outgoing,
} from '@penmoss/editor';
import { Backlinks, type OutgoingProps } from '@penmoss/ui/panels/Backlinks';
import type { CollabEditor } from '@penmoss/editor';
type Editor = CollabEditor['editor'];
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import {
  hasTabs,
  isPlainLeftClick,
  isWindowClick,
  navigate,
  openIntent,
  openPath,
} from '../router';
import { openNoteWindow } from '../window';
import {
  cachedBacklinks,
  listKey,
  loadBacklinks,
  localLinked,
  othersKey,
  type Backlinks as BacklinksData,
} from './backlinks';
import { noteHref } from './directory';
import { useDeferredNoteList, useNoteEntry, useNotes } from './hooks';
import { showToast } from '../toasts';
import { useDirectory } from './directory-hooks';
import { displayTitle, type NoteListEntry } from './list';

/** How long the list must be quiet before the panel asks again (never before its first look). */
const RELOAD_DELAY_MS = 800;

/** How long typing must pause before Outgoing Links looks at the note again (PEN-373). */
const OUTGOING_DELAY_MS = 300;

/** Matches the names of a list's notes, kept as titles and aliases change. */
function notesMatcher(): (list: readonly NoteListEntry[]) => MentionMatcher {
  const matched = new MentionNames();
  const targets = new Map<string, MentionTarget>();
  let matcher = matched.change([], []);
  return (list) => {
    const listed = new Set<string>();
    const added: MentionTarget[] = [];
    const removed: MentionTarget[] = [];
    for (const entry of list) {
      if (entry.kind === 'base') continue;
      listed.add(entry.id);
      const title = displayTitle(entry.title);
      const names = aliasesOf(entry.properties);
      const known = targets.get(entry.id);
      const same =
        known?.title === title &&
        known.names.length === names.length &&
        names.every((name, i) => name === known.names[i]);
      if (same) continue;
      if (known) removed.push(known);
      const target = { id: entry.id, title, names };
      targets.set(entry.id, target);
      added.push(target);
    }
    if (targets.size !== listed.size) {
      for (const [id, target] of targets) {
        if (listed.has(id)) continue;
        targets.delete(id);
        removed.push(target);
      }
    }
    if (added.length + removed.length > 0) matcher = matched.change(added, removed);
    return matcher;
  };
}

const matchers = new WeakMap<object, ReturnType<typeof notesMatcher>>();

/** A notebook's matcher, kept from note to note: made for each one opened, it took 0.1 s. */
function matcherFor(notes: ReturnType<typeof useNotes>) {
  let matcher = matchers.get(notes);
  if (!matcher) matchers.set(notes, (matcher = notesMatcher()));
  return matcher;
}

/**
 * Outgoing Links (PEN-373): read from the open editor as it changes (typing pauses), or, with no
 * editor (a base's or plugin item's panel), from the note's stored links, with no mentions.
 */
function useOutgoing(
  noteId: string,
  editor: Editor | null,
  list: readonly NoteListEntry[],
  localLinks: () => ReturnType<ReturnType<typeof useNotes>['localLinks']>,
): Outgoing {
  const notes = useNotes();
  const matcherOf = matcherFor(notes);
  const matcher = useMemo(() => matcherOf(list), [matcherOf, list]);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setRevision((value) => value + 1), OUTGOING_DELAY_MS);
    };
    editor.on('update', changed);
    return () => {
      editor.off('update', changed);
      if (timer) clearTimeout(timer);
    };
  }, [editor]);
  return useMemo(() => {
    if (editor && !editor.isDestroyed) return outgoingOf(editor.state.doc, noteId, matcher);
    const own = localLinks().find((note) => note.id === noteId);
    const links = new Map<string, { noteId: string | null; target: string; count: number }>();
    for (const link of own?.links ?? []) {
      const key = link.noteId ?? `?${link.target.toLocaleLowerCase()}`;
      const entry = links.get(key);
      if (entry) entry.count++;
      else if (link.noteId !== noteId)
        links.set(key, { noteId: link.noteId, target: link.target, count: 1 });
    }
    return { links: [...links.values()], mentions: [] };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revision` is when the note changed.
  }, [editor, noteId, matcher, revision, editor ? null : list]);
}

/**
 * The open note's backlinks (T16), from this device's index, reloaded when other notes change
 * (not while typing in this one) and when the window shows again (A861: no polling). Other
 * Macs' edits reach the list when their notebook's sync pulls them in. They show at once
 * (PEN-337): the linked mentions come from the link index in memory, and what was shown for the
 * note last time stands while the unlinked mentions are looked for again.
 */
export function BacklinksPanel({
  noteId,
  editor = null,
}: {
  noteId: string;
  /** The open note's editor: Outgoing Links reads it and Link edits it (PEN-373). */
  editor?: Editor | null;
}) {
  const notes = useNotes();
  const directory = useDirectory();
  const list = useDeferredNoteList();
  const [loaded, setLoaded] = useState<{ id: string; data: BacklinksData } | null>(null);
  const [tick, setTick] = useState(0);

  const own = useNoteEntry(noteId);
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
  // A look that ends after a newer one began still shows, while the panel is up: dropping it
  // left "Looking for mentions…" up until something else drew the panel again.
  const mounted = useRef(true);
  const asked = useRef(0);
  const shownLook = useRef(0);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );
  useEffect(() => {
    mounted.current = true;
    const first = looked.current !== noteId;
    looked.current = noteId;
    const look = () => {
      const which = ++asked.current;
      return loadBacklinks(notes, noteId, title, listKey(list), aliases).then(
        (found) => {
          // Never an older look's lists over a newer one's.
          if (!mounted.current || which < shownLook.current) return;
          shownLook.current = which;
          setLoaded({ id: noteId, data: found });
        },
        (error: unknown) => console.warn('[backlinks] could not load', error),
      );
    };
    const timer = first ? null : setTimeout(() => void look(), RELOAD_DELAY_MS);
    if (first) void look();
    return () => {
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `others` stands for the list.
  }, [notes, noteId, title, aliasKey, others, tick]);

  const found = useOutgoing(noteId, editor, list, () => notes.localLinks());
  const outgoing: OutgoingProps = {
    links: found.links.map((link) => {
      const id = link.noteId ?? directory.resolve(link.target);
      return { noteId: id, title: (id ? directory.title(id) : null) ?? link.target };
    }),
    mentions: found.mentions,
    onCreate: (title) => {
      const id = directory.resolve(title) ?? directory.create(title);
      if (!id) return;
      if (editor && editor.isEditable) pointLinks(editor, title, id);
      navigate(noteHref(id));
    },
    onLink:
      editor && editor.isEditable
        ? (id) => {
            const entry = list.find((item) => item.id === id);
            if (!entry) return;
            const title = displayTitle(entry.title);
            const count = linkMentions(editor, {
              id,
              title,
              names: aliasesOf(entry.properties),
            });
            if (count > 0) {
              showToast({
                text: count === 1 ? `Linked “${title}”` : `Linked “${title}” ${count} times`,
                tone: 'done',
                testId: 'links-linked',
              });
            }
          }
        : null,
  };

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
      outgoing={outgoing}
    />
  );
}
