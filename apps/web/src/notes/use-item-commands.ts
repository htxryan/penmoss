/**
 * Shared item-note commands across notes, bases, and plugin items (`note.delete`,
 * `note.copyAgentReference`, `note.pinQuickAccess`, `note.openInNewWindow`, `note.openInBrowser`).
 */
import { MAX_BOOKMARKS } from '@penmoss/core/quick-access';
import { useCommand } from '../commands';
import { useQuickAccess } from '../sidebar';
import { showToast } from '../toasts';
import { openNoteWindow } from '../window';
import { COPIED_AGENT_REFERENCE, useCopyAgentReference } from './agent-reference';
import { useNotes } from './hooks';
import { trashNotes } from './note-actions';
import { useOpenInBrowser } from './open-in-browser';

export function useItemNoteCommands({
  id,
  getTitle,
  noun,
  onBeforeDelete,
  onDeleted,
  onCopied,
  onQuickAccessFull,
}: {
  readonly id: string;
  readonly getTitle: () => string;
  /** Lowercase noun for the Quick Access full message ("note", "base", "page", …). */
  readonly noun: string;
  readonly onBeforeDelete?: () => void;
  readonly onDeleted?: () => void;
  /** Optional custom feedback for Copy Agent Reference (defaults to `copy-status` toast). */
  readonly onCopied?: (text: string, ok: boolean) => void;
  /** Optional custom feedback when Quick Access is full (defaults to error toast). */
  readonly onQuickAccessFull?: (message: string) => void;
}) {
  const notes = useNotes();
  const quickAccess = useQuickAccess();
  const copyAgentReference = useCopyAgentReference();
  const pinned = quickAccess.pinned(id);

  const onDelete = () => {
    void trashNotes(notes, [{ id, title: getTitle() }], {
      ...(onBeforeDelete ? { onBefore: onBeforeDelete } : {}),
      ...(onDeleted ? { onAfter: onDeleted } : {}),
    });
  };

  useCommand('note.delete', onDelete);

  useCommand('note.copyAgentReference', () => {
    void copyAgentReference(id).then((done) => {
      const text = done ? COPIED_AGENT_REFERENCE : 'Could not copy the agent reference';
      if (onCopied) {
        onCopied(text, done);
      } else {
        showToast({
          text,
          tone: done ? 'done' : 'error',
          testId: 'copy-status',
        });
      }
    });
  });

  useCommand(
    'note.pinQuickAccess',
    () => {
      if (!quickAccess.toggle(id)) {
        const message = `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin this ${noun}.`;
        if (onQuickAccessFull) onQuickAccessFull(message);
        else showToast({ text: message, tone: 'error' });
      }
    },
    () => quickAccess.canChange,
  );

  // T45 (A710): always a new window, so several can show this item.
  useCommand('note.openInNewWindow', () => openNoteWindow(id));

  const canOpenInBrowser = useOpenInBrowser(id);

  return { pinned, canOpenInBrowser, onDelete };
}
