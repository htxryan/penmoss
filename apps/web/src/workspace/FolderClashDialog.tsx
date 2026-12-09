import { useState } from 'react';

import { ConfirmDialog } from '../shell/ConfirmDialog';
import { freeName } from './folder-clash';

export type ClashChoice =
  | { readonly kind: 'merge' }
  | { readonly kind: 'rename-moving'; readonly name: string }
  | { readonly kind: 'rename-there'; readonly name: string };

/**
 * A folder moved where a folder of the same name is (PEN-311 item 10): nothing moves until the
 * person merges the two, or renames one of them. `taken` are the names already in the
 * destination, which a new name must not repeat.
 */
export function FolderClashDialog({
  name,
  destination,
  taken,
  onChoose,
  onCancel,
}: {
  readonly name: string;
  /** Where it is moving, in words: “Projects”, or the top level. */
  readonly destination: string;
  readonly taken: readonly string[];
  readonly onChoose: (choice: ClashChoice) => void;
  readonly onCancel: () => void;
}) {
  const [kind, setKind] = useState<ClashChoice['kind']>('merge');
  const [moving, setMoving] = useState(() => freeName(name, taken));
  const [there, setThere] = useState(() => freeName(name, taken));
  const typed = kind === 'rename-moving' ? moving : kind === 'rename-there' ? there : null;
  const problem =
    typed === null
      ? null
      : !typed.trim()
        ? 'Type a name.'
        : taken.some((each) => each.trim().toLocaleLowerCase() === typed.trim().toLocaleLowerCase())
          ? `${destination} has a folder named “${typed.trim()}” already.`
          : null;
  const submit = () => {
    if (problem) return;
    onChoose(
      kind === 'merge'
        ? { kind }
        : { kind, name: (kind === 'rename-moving' ? moving : there).trim() },
    );
  };
  return (
    <ConfirmDialog
      title={`${destination === 'the top level' ? 'The Top Level' : destination} Has a Folder Named “${name}”`}
      testId="folder-clash-dialog"
      className="confirm folder-clash"
      onCancel={onCancel}
      onSubmit={submit}
    >
      <p>Merge the two folders, or rename one of them, to move it.</p>
      <div className="tags-merge-list" role="radiogroup" aria-label="What to Do">
        <label className="tags-merge-option" data-on={kind === 'merge'}>
          <input
            type="radio"
            name="folder-clash"
            data-event="tree.folder-clash.merge"
            checked={kind === 'merge'}
            autoFocus
            onChange={() => setKind('merge')}
          />
          <span>Merge Them: Its Notes and Folders Go Into the Other</span>
        </label>
        <label className="tags-merge-option" data-on={kind === 'rename-moving'}>
          <input
            type="radio"
            name="folder-clash"
            data-event="tree.folder-clash.rename-moving"
            checked={kind === 'rename-moving'}
            onChange={() => setKind('rename-moving')}
          />
          <span>Rename the Folder Moving</span>
        </label>
        {kind === 'rename-moving' ? (
          <input
            className="input folder-clash-name"
            aria-label="New Name for the Folder Moving"
            value={moving}
            autoFocus
            onChange={(event) => setMoving(event.target.value)}
          />
        ) : null}
        <label className="tags-merge-option" data-on={kind === 'rename-there'}>
          <input
            type="radio"
            name="folder-clash"
            data-event="tree.folder-clash.rename-there"
            checked={kind === 'rename-there'}
            onChange={() => setKind('rename-there')}
          />
          <span>Rename the Folder Already There</span>
        </label>
        {kind === 'rename-there' ? (
          <input
            className="input folder-clash-name"
            aria-label="New Name for the Folder Already There"
            value={there}
            autoFocus
            onChange={(event) => setThere(event.target.value)}
          />
        ) : null}
      </div>
      {problem ? (
        <p className="kb-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="tree.folder-clash.cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="tree.folder-clash.submit"
          disabled={problem !== null}
        >
          {kind === 'merge' ? 'Merge Folders' : 'Rename and Move'}
        </button>
      </div>
    </ConfirmDialog>
  );
}
