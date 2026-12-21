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
import { useBookmarks } from '../sidebar';
import type { FindBarRequest } from './FindBar';
import type { NotePanelTab } from './NoteActions';
import { useItemNoteCommands } from './use-item-commands';

/** The whole note, copied from the actions menu or the palette (T15). */
type CopyFormat = 'markdown' | 'rich';

export function useNoteCommands({
  id,
  title,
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
  const bookmarks = useBookmarks();
  const { pinned, canOpenInBrowser } = useItemNoteCommands({
    id,
    getTitle: () => titleRef.current?.value ?? title,
    noun: 'note',
    onBeforeDelete: dontKeep,
    ...(onDeleted ? { onDeleted } : {}),
    onCopied: showCopied,
    onQuickAccessFull: setNotice,
  });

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

  // ⌘⇧M / Ctrl+Shift+M by default (as in the prototype), through the command registry (T20).
  useCommand('note.toggleSource', () => toggleSourceRef.current());
  useCommand('note.focusTitle', () => titleRef.current?.focus());
  // The header's Copy menu (T15) copies the whole note; the palette runs the same commands.
  useCommand('note.copyMarkdown', () => copyNote('markdown'));
  useCommand('note.copyRich', () => copyNote('rich'));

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

  return {
    pinned,
    canOpenInBrowser,
    findRequest,
    setFindRequest,
    findTarget,
    setSourceFindTarget,
  };
}
