import { Icon } from '@penmoss/ui/icons';
import { useState, useSyncExternalStore } from 'react';
import { showToast } from '../toasts';
import { trashedNote } from '../trash';
import { useNotes } from './hooks';
import { RestoreNeedsFolder } from './trash';

/**
 * Says an open note, base or item is in Trash, where a link, a tab or Back can still open it, with
 * Restore, which puts it back in its folder.
 */
export function InTrashNotice({ id, what }: { readonly id: string; readonly what: string }) {
  const notes = useNotes();
  const read = () => notes.inTrash(id);
  const inTrash = useSyncExternalStore(notes.subscribe, read, read);
  const [busy, setBusy] = useState(false);
  if (!inTrash) return null;

  const restore = async () => {
    setBusy(true);
    try {
      await notes.restoreFromTrash(id);
      // Its Undo, still on screen, has nothing left to undo.
      if (trashedNote.get()?.notes.every((note) => note.id === id)) trashedNote.set(null);
      showToast({ text: 'Restored from Trash', tone: 'done', testId: 'restored-toast' });
    } catch (error) {
      const text =
        error instanceof RestoreNeedsFolder
          ? 'The folder it was in is gone. Restore it from Trash, where you can choose one.'
          : error instanceof Error
            ? error.message
            : String(error);
      showToast({ text, tone: 'error', testId: 'restored-toast' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="notice in-trash" role="status" data-testid="in-trash">
      <Icon name="trash" />
      <span>This {what} is in Trash.</span>
      <button
        type="button"
        className="btn"
        data-ui="item"
        data-event="trash.restore"
        disabled={busy}
        onClick={() => void restore()}
      >
        <Icon name="undo" />
        Restore
      </button>
    </div>
  );
}
