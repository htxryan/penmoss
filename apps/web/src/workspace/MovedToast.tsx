import { Icon } from '@penmoss/ui/icons';
import { useSyncExternalStore } from 'react';
import { ActionToast, showToast, ToastSlot, useHeldTimeout } from '../toasts';
import { MOVED_MS, movedCount, movedItems, undoMove } from './moved';

/** "Moved “…” to “…”" with Undo, after a drag in the tree or Move to Folder… puts something in another folder. */
export function MovedToast() {
  const moved = useSyncExternalStore(movedItems.subscribe, movedItems.get, movedItems.get);
  const setHeld = useHeldTimeout(moved, MOVED_MS, () => movedItems.set(null));
  const undo = () => {
    if (!moved) return;
    movedItems.set(null);
    const refused = undoMove(moved);
    if (refused) showToast({ text: refused, tone: 'error', testId: 'tree-message' });
  };
  return (
    <ToastSlot>
      {moved ? (
        <ActionToast
          tone="done"
          testId="moved-toast"
          data-event="tree.toast.dismiss"
          icon={<Icon name="check" className="toast-glyph" />}
          actions={
            <button
              type="button"
              className="toast-action"
              data-ui="submit"
              data-event="tree.toast.undo"
              data-testid="moved-undo"
              onClick={undo}
            >
              Undo
            </button>
          }
          onDismiss={() => movedItems.set(null)}
          onHold={setHeld}
        >
          Moved{' '}
          {moved.places.length === 1 ? (
            <>
              “<bdi>{moved.places[0]!.name}</bdi>”
            </>
          ) : (
            movedCount(moved.places)
          )}{' '}
          to{' '}
          {moved.folder === null ? (
            'the top level'
          ) : (
            <>
              “<bdi>{moved.folder}</bdi>”
            </>
          )}
        </ActionToast>
      ) : null}
    </ToastSlot>
  );
}
