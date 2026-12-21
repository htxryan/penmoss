/**
 * Comment state, editor thread decorations, floating popover, and slot listeners for an open note
 * (T48, T52 item 5).
 */
import {
  COMMENT_ADD_EVENT,
  COMMENT_OPEN_EVENT,
  revealThread,
  selectionAnchor,
  showCommentThreads,
  showPendingComment,
  type CollabEditor,
} from '@penmoss/editor';
import { shownInNote } from '@penmoss/model/comments';
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useCommand } from '../commands';
import type { Workspace } from '../workspace';
import type { FloatingComment } from './CommentPopover';
import { floats, useGoneDeliveries, useThreads } from './comments';

export function useNoteComments({
  id,
  ready,
  replica,
  workspace,
  editorRef,
  slotRef,
  showPanel,
  showComments,
}: {
  readonly id: string;
  readonly ready: boolean;
  readonly replica: Yjs14Replica | null;
  readonly workspace: Workspace | null;
  readonly editorRef: RefObject<CollabEditor | null>;
  readonly slotRef: RefObject<HTMLDivElement | null>;
  readonly showPanel: boolean;
  readonly showComments: () => void;
}) {
  const threads = useThreads(replica);
  useGoneDeliveries(replica, workspace);

  /** The thread picked in the panel or the note (T48). */
  const [activeThread, setActiveThread] = useState<string | null>(null);
  /**
   * A comment floating over the note at its passage (T52 item 5): a new thread on the selection
   * the editor's Comment was asked on, or a thread opened from its passage or the list.
   */
  const [floating, setFloating] = useState<FloatingComment | null>(null);
  /** Add Note Comment: a thread on the note as a whole being written in the Comments tab. */
  const [noteDraft, setNoteDraft] = useState(false);

  // Another note in this view: no thread is picked out or floating, and no note comment is
  // being written.
  const [commentsFor, setCommentsFor] = useState(id);
  if (commentsFor !== id) {
    setCommentsFor(id);
    setActiveThread(null);
    setFloating(null);
    setNoteDraft(false);
  }

  // Comment threads (T48): the editor draws the open ones and picks out the active one.
  useEffect(() => {
    const collab = editorRef.current;
    if (!ready || !collab) return;
    showCommentThreads(collab.editor, shownInNote(threads, activeThread), activeThread);
  }, [ready, threads, activeThread, editorRef]);

  // A new thread's passage is marked while its composer floats (T52), until it is sent or not.
  const pendingAnchor = floating?.kind === 'draft' ? floating.draft.anchor : null;
  useEffect(() => {
    const editor = editorRef.current?.editor;
    if (!ready || !editor || !pendingAnchor) return;
    showPendingComment(editor, pendingAnchor);
    // Gone once it is sent or cancelled, and from a kept editor when another note opens.
    return () => showPendingComment(editor, null);
  }, [ready, pendingAnchor, editorRef]);

  /** Closes the floating comment; `refocus`: the editor takes focus again (Escape, Cancel). */
  const floatingRef = useRef(floating);
  useLayoutEffect(() => {
    floatingRef.current = floating;
  });
  const closeFloating = useCallback(
    (refocus: boolean) => {
      // A thread closed is no longer the one picked out in the note.
      if (floatingRef.current?.kind === 'thread') setActiveThread(null);
      setFloating(null);
      if (refocus) editorRef.current?.editor.view.focus();
    },
    [editorRef],
  );

  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) return;
    const onAdd = () => {
      const editor = editorRef.current?.editor;
      if (!editor) return;
      const anchor = selectionAnchor(editor.state);
      if (!anchor) return;
      setActiveThread(null);
      setFloating({ kind: 'draft', draft: anchor });
    };
    const onOpen = (event: Event) => {
      const threadId = (event as CustomEvent<{ threadId?: string }>).detail.threadId;
      if (!threadId) return;
      setActiveThread(threadId);
      // From a point's marker by keyboard, the thread takes focus; a click leaves the caret.
      const marker = document.activeElement?.classList.contains('pm-comment-marker') === true;
      setFloating({ kind: 'thread', id: threadId, focus: marker });
    };
    slot.addEventListener(COMMENT_ADD_EVENT, onAdd);
    slot.addEventListener(COMMENT_OPEN_EVENT, onOpen);
    return () => {
      slot.removeEventListener(COMMENT_ADD_EVENT, onAdd);
      slot.removeEventListener(COMMENT_OPEN_EVENT, onOpen);
    };
  }, [showComments, editorRef, slotRef]);

  // T52 item 5: a thread on the note as a whole, written at the top of the Comments tab.
  useCommand(
    'note.addNoteComment',
    () => {
      setFloating(null);
      setNoteDraft(true);
      showComments();
    },
    () => replica !== null,
  );

  /** A thread picked in the Comments tab; one with a passage floats there (T52 item 5). */
  const onActiveThread = (thread: string | null, reveal: boolean) => {
    setActiveThread(thread);
    const editor = editorRef.current?.editor;
    if (!thread || !reveal || !editor) return;
    revealThread(editor, thread);
    // A thread with a passage opens floating there (T52 item 5); one with no passage
    // stays in the list.
    const placed = threads.find((each) => each.thread.id === thread);
    if (showPanel && placed && floats(placed)) {
      setFloating({ kind: 'thread', id: thread, focus: true });
    }
  };

  return {
    threads,
    activeThread,
    setActiveThread,
    floating,
    noteDraft,
    setNoteDraft,
    closeFloating,
    onActiveThread,
  };
}
