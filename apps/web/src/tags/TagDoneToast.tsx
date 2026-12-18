import { Icon } from '@penmoss/ui/icons';
import { useState } from 'react';
import { showToast, useHeldTimeout } from '../toasts/toasts';
import { ActionToast } from '../toasts/ActionToast';
import { ToastSlot } from '../toasts/ToastSlot';
import { counted } from '@penmoss/core/words';

/** What a rename, merge or delete did (the Tags page, the sidebar's Tags, Properties), with its Undo. */
export interface TagDone {
  /** `Renamed #a to #b in 3 notes.` */
  readonly text: string;
  /** Puts it back; resolves with the notes it changed. */
  readonly undo: () => Promise<number>;
  /** What the toast says once undone, when not the notes' count (a tag's description, A1677). */
  readonly undone?: string;
}

/** How long the toast shows while neither pointed at nor focused. */
const TAG_DONE_MS = 8000;

/**
 * A tag change's toast, on the Tags page and the sidebar's Tags (finding 8 of Ryan's review of
 * #192; A1508): what it did, with
 * Undo in place of a confirm before a rename. It waits while pointed at or focused, as Trash's
 * Undo does (A524), so a keyboard user has no time limit.
 */
export function TagDoneToast({
  done,
  onClose,
  kind = 'tag',
}: {
  readonly done: TagDone | null;
  readonly onClose: () => void;
  /** Whose change: a tag's, or a property's on the Properties page (B3), with its own ids. */
  readonly kind?: 'tag' | 'property';
}) {
  const ids =
    kind === 'tag'
      ? { toast: 'tag-done-toast', dismiss: 'toast.tag-done.dismiss', undo: 'tags.toast.undo' }
      : {
          toast: 'property-done-toast',
          dismiss: 'toast.property-done.dismiss',
          undo: 'properties.toast.undo',
        };
  const [busy, setBusy] = useState(false);

  const setHeld = useHeldTimeout(done, TAG_DONE_MS, onClose);

  const undo = async () => {
    if (!done) return;
    setBusy(true);
    try {
      const notes = await done.undo();
      showToast({
        text: done.undone ?? `Undone: ${counted(notes, 'note is', 'notes are')} as they were.`,
        tone: 'done',
        testId: `${kind}-undone-toast`,
      });
    } catch (caught) {
      showToast({
        text: `Could not undo: ${caught instanceof Error ? caught.message : String(caught)}`,
        tone: 'error',
      });
    } finally {
      setBusy(false);
      setHeld(false);
      onClose();
    }
  };

  return (
    <ToastSlot>
      {done ? (
        <ActionToast
          tone="done"
          testId={ids.toast}
          data-event={ids.dismiss}
          icon={<Icon name="check" className="toast-glyph" />}
          actions={
            <button
              type="button"
              className="toast-action"
              data-ui="submit"
              data-event={ids.undo}
              disabled={busy}
              onClick={() => void undo()}
              data-testid={`${kind}-undo`}
            >
              Undo
            </button>
          }
          onDismiss={onClose}
          onHold={setHeld}
        >
          {done.text}
        </ActionToast>
      ) : null}
    </ToastSlot>
  );
}
