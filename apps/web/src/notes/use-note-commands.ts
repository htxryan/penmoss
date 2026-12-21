/**
 * Note commands and Find & Replace state for an open note (T15, T20, T45, T51, PEN-360, PEN-370).
 */
import {
  MAX_BOOKMARKS,
  findBookmark,
  newBookmarkId,
  type Bookmark,
} from '@penmoss/core/quick-access';
import { editorFindTarget, type CollabEditor, type FindTarget } from '@penmoss/editor';
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import { useMemo, useState, type RefObject } from 'react';
import { useCommand } from '../commands';
import { navigate } from '../router';
import { useBookmarks, useQuickAccess } from '../sidebar';
import { closeTabsOfTrashed } from '../tabs';
import { trashedNote } from '../trash';
import { openNoteWindow } from '../window';
import { COPIED_AGENT_REFERENCE, useCopyAgentReference } from './agent-reference';
import type { FindBarRequest } from './FindBar';
import type { NotePanelTab } from './NoteActions';
import { useOpenInBrowser } from './open-in-browser';
import type { Notes } from './service';

/** The whole note, copied from the actions menu or the palette (T15). */
type CopyFormat = 'markdown' | 'rich';

export function useNoteCommands({
  id,
  title,
  notes,
  editor,
  ready,
  replica,
  showSource,
  tagsPinned,
  editorRef,
  titleRef,
  toggleSourceRef,
  dontKeep,
  onDeleted,
  openTab,
  setAddingTag,
  setNotice,
  showCopied,
}: {
  readonly id: string;
  readonly title: string;
  readonly notes: Notes;
  readonly editor: CollabEditor | null;
  readonly ready: boolean;
  readonly replica: Yjs14Replica | null;
  readonly showSource: boolean;
  readonly tagsPinned: boolean;
  readonly editorRef: RefObject<CollabEditor | null>;
  readonly titleRef: RefObject<HTMLTextAreaElement | null>;
  readonly toggleSourceRef: RefObject<() => void>;
  readonly dontKeep: () => void;
  readonly onDeleted: (() => void) | undefined;
  readonly openTab: (tab: NotePanelTab) => void;
  readonly setAddingTag: (adding: boolean) => void;
  readonly setNotice: (notice: string | null) => void;
  readonly showCopied: (text: string, ok: boolean) => void;
}) {
  const copyAgentReference = useCopyAgentReference();
  /** Quick Access (T51, A946): whether this note is pinned, and the ⋯ menu's Pin or Unpin. */
  const quickAccess = useQuickAccess();
  const bookmarks = useBookmarks();
  const pinned = quickAccess.pinned(id);

  // Find and Replace (PEN-360): the bar under the note's top bar, over the editor or the source.
  const [findRequest, setFindRequest] = useState<FindBarRequest | null>(null);
  const [sourceFindTarget, setSourceFindTarget] = useState<FindTarget | null>(null);
  const editorTarget = useMemo(
    () => (editor && ready ? editorFindTarget(editor.editor) : null),
    [editor, ready],
  );
  const findTarget = showSource ? sourceFindTarget : editorTarget;
  const findEditable = editor?.editor.isEditable !== false;

  /** Opens the bar (or asks it again): the selection's text, when short, is the query. */
  const openFind = (replace: boolean, step?: 1 | -1) => {
    const collab = editorRef.current;
    let query: string | undefined;
    if (!step && collab && !showSource) {
      const { from, to } = collab.editor.state.selection;
      const text = collab.editor.state.doc.textBetween(from, to, '\n');
      if (text.length > 0 && text.length <= 200 && !text.includes('\n')) query = text;
    }
    setFindRequest((was) => ({
      replace,
      query,
      seq: (was?.seq ?? 0) + 1,
      step,
      focus: !step || !was,
    }));
  };

  useCommand(
    'note.find',
    () => openFind(false),
    () => findTarget !== null,
  );
  useCommand(
    'note.findReplace',
    () => openFind(true),
    () => findTarget !== null && findEditable,
  );
  useCommand(
    'note.findNext',
    () => openFind(findRequest?.replace ?? false, 1),
    () => findTarget !== null,
  );
  useCommand(
    'note.findPrevious',
    () => openFind(findRequest?.replace ?? false, -1),
    () => findTarget !== null,
  );

  // Another note in this view: the bar closes.
  const [findFor, setFindFor] = useState(id);
  if (findFor !== id) {
    setFindFor(id);
    setFindRequest(null);
  }

  const copyNote = (format: CopyFormat) => {
    editorRef.current?.editor.commands.copyNoteAs(format);
  };

  const onDelete = () => {
    // Not kept for a switch back: it is in Trash.
    dontKeep();
    const done = notes.deleteNote(id);
    if (onDeleted) onDeleted();
    // Its tabs close (PEN-140, A1501); with none (no tabs here), the app goes home.
    else if (!closeTabsOfTrashed([id])) navigate('/');
    // With Undo, and focus on it (A524); Undo waits for the move to finish.
    trashedNote.set({
      notes: [{ id, title: titleRef.current?.value ?? title }],
      done,
      from: notes,
    });
  };

  // ⌘⇧M / Ctrl+Shift+M by default (as in the prototype), through the command registry (T20).
  useCommand('note.toggleSource', () => toggleSourceRef.current());
  useCommand('note.delete', onDelete);
  useCommand('note.focusTitle', () => titleRef.current?.focus());
  // The header's Copy menu (T15) copies the whole note; the palette runs the same commands.
  useCommand('note.copyMarkdown', () => copyNote('markdown'));
  useCommand('note.copyRich', () => copyNote('rich'));
  // T52 item 4: what an agent needs to find this note through the Penmoss MCP server.
  useCommand('note.copyAgentReference', () => {
    void copyAgentReference(id).then((done) =>
      showCopied(done ? COPIED_AGENT_REFERENCE : 'Could not copy the agent reference', done),
    );
  });

  // Tags are edited in the Info panel (T41): adding one opens it, unless they are pinned under
  // the title (T62 item 4), where the field opens instead.
  useCommand(
    'note.addTag',
    () => {
      if (!tagsPinned) openTab('info');
      setAddingTag(true);
    },
    () => replica !== null,
  );

  // T51 (A946): pinned at the end of Quick Access, or out of it; a full list says so.
  useCommand(
    'note.pinQuickAccess',
    () => {
      if (!quickAccess.toggle(id)) {
        setNotice(
          `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin this note.`,
        );
      }
    },
    () => quickAccess.canChange,
  );

  // PEN-370: the heading the caret is under, as a Quick Access bookmark that opens the note there.
  useCommand(
    'note.bookmarkHeading',
    () => {
      const ed = editorRef.current?.editor;
      if (!ed) return;
      const { doc, selection } = ed.state;
      let heading: string | null = null;
      doc.forEach((node, offset) => {
        if (offset <= selection.from && node.type.name === 'heading') {
          heading = node.textContent.trim() || heading;
        }
      });
      if (heading === null) {
        setNotice('Put the cursor under a heading to add it to Quick Access.');
        return;
      }
      const item: Bookmark = {
        kind: 'heading',
        id: newBookmarkId('heading'),
        noteId: id,
        heading,
      };
      if (findBookmark(bookmarks.list, item)) {
        setNotice(`“${heading as string}” is in Quick Access.`);
      } else if (bookmarks.add(item)) {
        setNotice(`Added “${heading as string}” to Quick Access.`);
      } else {
        setNotice(
          `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to add this heading.`,
        );
      }
    },
    () => bookmarks.canChange && replica !== null,
  );

  // T45 (A710): always a new window, so several can show this note.
  useCommand('note.openInNewWindow', () => openNoteWindow(id));
  const canOpenInBrowser = useOpenInBrowser(id);

  return {
    pinned,
    canOpenInBrowser,
    findRequest,
    setFindRequest,
    findTarget,
    setSourceFindTarget,
  };
}
