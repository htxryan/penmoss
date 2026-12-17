import { fuzzyMatch, highlightRuns } from '@penmoss/core/fuzzy';
import type { MergePlace } from '@penmoss/model/note-composer';
import { Icon } from '@penmoss/ui/icons';
import { useId, useMemo, useState } from 'react';
import { useTrackedDialog } from '../analytics/dialog';
import { displayTitle } from '../notes/list';
import { navigate, notePath } from '../router';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { DialogClose } from '../shell/DialogClose';
import { ModalOverlay } from '../shell/ModalOverlay';
import { PickerField, PickerListbox } from '../shell/picker';
import { usePickerList } from '../shell/picker-list';
import { Segmented } from '../shell/Segmented';
import { useSource } from '../sources/hooks';
import { closeTabsOfTrashed } from '../tabs/trash';
import { showToast } from '../toasts/toasts';
import { mergeNotes } from './merge';

const PLACES: ReadonlyArray<{ readonly value: MergePlace; readonly label: string }> = [
  { value: 'end', label: 'End of Note' },
  { value: 'start', label: 'Start of Note' },
];

/** At most this many notes listed before anything is typed. */
const SHOWN = 50;

/**
 * Merge Into Note… (PEN-373, Note Composer): the note to merge into, found as you type, then a
 * confirmation that names both notes and says what happens. The text goes at the end (or start),
 * tags and properties join, links follow, and the note goes to Trash.
 */
export function MergeOverlay({
  noteId,
  onClose,
}: {
  readonly noteId: string;
  readonly onClose: (restoreFocus?: boolean) => void;
}) {
  const source = useSource();
  const [into, setInto] = useState<{ readonly id: string; readonly title: string } | null>(null);
  const [place, setPlace] = useState<MergePlace>('end');
  const [busy, setBusy] = useState(false);
  const id = useId();
  if (!source) return null;
  const title = displayTitle(
    source.notes.list().find((entry) => entry.id === noteId)?.title ?? '',
  );

  if (!into) {
    return <MergePicker noteId={noteId} title={title} onChoose={setInto} onClose={onClose} />;
  }

  const merge = () => {
    if (busy) return;
    setBusy(true);
    mergeNotes(source, noteId, into.id, place).then(
      ({ relinked }) => {
        onClose(false);
        closeTabsOfTrashed([noteId]);
        navigate(notePath(into.id));
        showToast({
          text:
            relinked > 0
              ? `Merged into “${into.title}”; links in ${relinked === 1 ? '1 note' : `${relinked} notes`} now point there`
              : `Merged into “${into.title}”`,
          tone: 'done',
          testId: 'merge-done',
        });
      },
      (error: unknown) => {
        onClose();
        showToast({
          text: `Couldn’t merge: ${error instanceof Error ? error.message : String(error)}`,
          tone: 'error',
          testId: 'merge-error',
        });
      },
    );
  };

  return (
    <ConfirmDialog
      title={`Merge “${title}” Into “${into.title}”?`}
      className="confirm merge-dialog"
      dialog="merge"
      testId="merge-dialog"
      onCancel={() => onClose()}
      onSubmit={merge}
    >
      <p className="t-body">
        Its text, tags and properties go into “<span data-user-text="">{into.title}</span>”, and
        links to it will point there. “<span data-user-text="">{title}</span>” moves to Trash;
        restoring it doesn’t take the text back out.
      </p>
      <div className="settings-field">
        <span id={`${id}-place`}>Put It At</span>
        <Segmented
          name={`${id}-place-radio`}
          value={place}
          options={PLACES.map((each) => ({ ...each, testId: `merge-place-${each.value}` }))}
          event="merge.place"
          labelledBy={`${id}-place`}
          onChange={setPlace}
        />
      </div>
      <div className="confirm-actions">
        <button
          data-ui="dismiss"
          type="button"
          className="btn"
          data-event="merge.cancel"
          onClick={() => onClose()}
        >
          Cancel
        </button>
        <button
          data-ui="submit"
          type="submit"
          className="btn danger-fill"
          data-testid="merge-submit"
          data-event="merge.submit"
          disabled={busy}
        >
          Merge
        </button>
      </div>
    </ConfirmDialog>
  );
}

/** The notes of the notebook to merge into, by title, the note itself left out. */
function MergePicker({
  noteId,
  title,
  onChoose,
  onClose,
}: {
  readonly noteId: string;
  readonly title: string;
  readonly onChoose: (note: { readonly id: string; readonly title: string }) => void;
  readonly onClose: (restoreFocus?: boolean) => void;
}) {
  const source = useSource();
  const tracked = useTrackedDialog('mergePicker');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const items = useMemo(() => {
    const notes = (source?.notes.list() ?? [])
      .filter(
        (entry) =>
          entry.id !== noteId &&
          (entry.kind === undefined ||
            entry.kind === 'note' ||
            entry.kind === 'daily' ||
            entry.kind === 'weekly'),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const q = query.trim();
    if (!q) {
      return notes
        .slice(0, SHOWN)
        .map((entry) => ({ id: entry.id, title: displayTitle(entry.title), indices: [] as number[] }));
    }
    return notes.flatMap((entry) => {
      const name = displayTitle(entry.title);
      const match = fuzzyMatch(q, name);
      return match ? [{ id: entry.id, title: name, indices: [...match.indices] }] : [];
    });
  }, [source, noteId, query]);
  const choose = (index: number) => {
    const item = items[index];
    if (!item) return;
    tracked.done();
    onChoose({ id: item.id, title: item.title });
  };
  const picker = usePickerList({ items, active, setActive, onChoose: choose, onClose });
  return (
    <ModalOverlay
      testId="merge-picker"
      className="palette merge-picker"
      label={`Merge “${title}” Into a Note`}
      onClose={onClose}
    >
      <div className="dlg-search">
        <PickerField
          dialog="mergePicker"
          picker={picker}
          aria-label="Note"
          placeholder="Merge into note…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
        <DialogClose label="Close Merge Into Note" onClose={() => onClose()} />
      </div>
      <PickerListbox picker={picker} label="Notes">
        {items.length === 0 ? (
          <p className="dlg-empty" role="status">
            No note matches “{query}”
          </p>
        ) : (
          items.map((item, index) => (
            <div
              key={item.id}
              {...picker.optionProps(index)}
              className="opt"
              data-testid="merge-option"
              data-event="merge-picker.choose"
              onClick={() => choose(index)}
            >
              <span className="oic" aria-hidden="true">
                <Icon name="file" size={14} />
              </span>
              <span className="ot" data-user-text="">
                {highlightRuns(item.title, item.indices).map((run, i) =>
                  run.match ? <b key={i}>{run.text}</b> : <span key={i}>{run.text}</span>,
                )}
              </span>
            </div>
          ))
        )}
      </PickerListbox>
      <div className="dlg-foot" aria-hidden="true">
        <span className="keys">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
        </span>
        Choose
        <span className="keys">
          <kbd>↵</kbd>
        </span>
        Merge Into
        <span className="grow" />
        <span className="keys">
          <kbd>Esc</kbd>
        </span>
        Cancel
      </div>
    </ModalOverlay>
  );
}
