import { Icon } from '@penmoss/ui/icons';
import { normaliseTag } from '@penmoss/core/tags';
import { counted } from '@penmoss/core/words';
import { useMemo, useState } from 'react';

import { ConfirmDialog } from '../shell/ConfirmDialog';
import { filterKey, notesText } from './manage';

/** What the sidebar's Add Tag… and Remove Tag… act on (PEN-311 item 1). */
export interface TagNotesTarget {
  readonly mode: 'add' | 'remove';
  readonly ids: readonly string[];
  /** The note's title, or the folder's name; null for several notes. */
  readonly name: string | null;
  readonly folder: boolean;
}

/**
 * Add Tag… and Remove Tag… on notes, a selection or a folder's notes at any depth (PEN-311
 * item 1). Add picks one of the tags in use, or a new one typed; Remove picks one the notes
 * carry. Either says how many notes it changes before anything does.
 */
export function TagNotesDialog({
  target,
  tagsOf,
  allNotes,
  onApply,
  onCancel,
}: {
  readonly target: TagNotesTarget;
  /** Each of the target's notes' tags, frontmatter and inline. */
  readonly tagsOf: (id: string) => readonly string[];
  /** Every note's tags, for the tags in use and their counts. */
  readonly allNotes: readonly (readonly string[])[];
  readonly onApply: (tag: string) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const adding = target.mode === 'add';
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const carried = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of target.ids)
      for (const tag of new Set(tagsOf(id))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return counts;
  }, [target.ids, tagsOf]);
  const inUse = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tags of allNotes)
      for (const tag of new Set(tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    return counts;
  }, [allNotes]);

  const key = filterKey(query);
  const pool = adding ? inUse : carried;
  const rows = [...pool]
    .filter(([tag]) => !key || tag.includes(key))
    .sort(([a], [b]) => a.localeCompare(b));
  const typed = adding && query.trim() ? normaliseTag(query) : null;
  const fresh = typed !== null && !pool.has(typed) ? typed : null;
  const chosen = fresh !== null && picked === null ? fresh : picked;
  const total = target.ids.length;
  const changes =
    chosen === null ? 0 : adding ? total - (carried.get(chosen) ?? 0) : (carried.get(chosen) ?? 0);

  const subject = target.folder
    ? `the ${counted(total, 'note')} in “${target.name ?? ''}”`
    : target.name !== null
      ? `“${target.name}”`
      : counted(total, 'note');
  const title = adding
    ? `Add a Tag to ${target.name !== null && !target.folder ? `“${target.name}”` : counted(total, 'Note')}`
    : `Remove a Tag from ${target.name !== null && !target.folder ? `“${target.name}”` : counted(total, 'Note')}`;
  const preview =
    chosen === null
      ? adding
        ? query.trim() && typed === null
          ? 'A tag is letters, digits, - and _, with / for levels, and no spaces.'
          : `Pick a tag for ${subject}, or type a new one.`
        : rows.length === 0 && !key
          ? `${target.name !== null && !target.folder ? 'It has' : 'They have'} no tags.`
          : `Pick the tag to remove from ${subject}.`
      : changes === 0
        ? adding
          ? `${total === 1 ? 'It has' : 'They all have'} #${chosen} already.`
          : `None of them has #${chosen}.`
        : adding
          ? `#${chosen} will be added to ${notesText(changes)}.`
          : `#${chosen} will be removed from ${notesText(changes)}, where it is written too.`;

  const submit = () => {
    if (chosen === null || changes === 0 || busy) return;
    setBusy(true);
    setError(null);
    onApply(chosen).catch((caught: unknown) => {
      setBusy(false);
      setError(caught instanceof Error ? caught.message : String(caught));
    });
  };

  return (
    <ConfirmDialog
      title={title}
      testId="tag-notes-dialog"
      className="confirm tags-dialog"
      onCancel={onCancel}
      onSubmit={submit}
    >
      <label className="tags-filter tags-merge-find">
        <Icon name="search" size={14} />
        <input
          className="input"
          type="search"
          aria-label={adding ? 'Find or Type a Tag' : 'Find a Tag'}
          placeholder={adding ? 'Find a tag, or type a new one' : 'Find a tag'}
          autoComplete="off"
          spellCheck={false}
          value={query}
          autoFocus
          onChange={(event) => {
            setQuery(event.target.value);
            setPicked(null);
          }}
        />
      </label>
      <div
        className="tags-merge-list"
        role="radiogroup"
        aria-label={adding ? 'Tag to Add' : 'Tag to Remove'}
      >
        {fresh !== null ? (
          <label className="tags-merge-option" data-on={chosen === fresh}>
            <input
              type="radio"
              data-event="tags.notes.tag"
              name="tag-notes"
              checked={chosen === fresh}
              onChange={() => setPicked(null)}
            />
            <span className="tags-merge-tag">#{fresh}</span>
            <span className="muted">New Tag</span>
          </label>
        ) : null}
        {rows.map(([tag, count]) => (
          <label key={tag} className="tags-merge-option" data-on={chosen === tag}>
            <input
              type="radio"
              data-event="tags.notes.tag"
              name="tag-notes"
              checked={chosen === tag}
              onChange={() => setPicked(tag)}
            />
            <span className="tags-merge-tag">#{tag}</span>
            <span className="muted">
              {adding ? notesText(count) : total === 1 ? '' : `${count} of ${total}`}
            </span>
          </label>
        ))}
      </div>
      <p className="tags-merge-preview" role="status" data-testid="tag-notes-preview">
        {preview}
      </p>
      {error ? (
        <p className="kb-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="tags.notes.cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className={adding ? 'btn primary' : 'btn danger-fill'}
          data-ui="submit"
          data-event={adding ? 'tags.notes.add' : 'tags.notes.remove'}
          disabled={chosen === null || changes === 0 || busy}
        >
          <Icon name={adding ? 'plus' : 'close'} size={14} />
          {adding ? 'Add Tag' : 'Remove Tag'}
        </button>
      </div>
    </ConfirmDialog>
  );
}
