import { Icon } from '@penmoss/ui/icons';
import { FOLDER_TRASH_DAYS, type TrashedFolder } from '@penmoss/model/workspace';
import { useState } from 'react';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { useNotes } from '../notes/hooks';
import { folderContents, restoredMessage } from './deleted-folders';
import { DeletedByChip } from './DeletedByChip';
import { trashDaysLeft } from './days-left';
import { counted, shortWhen } from '@penmoss/core/words';

/**
 * The deleted folders in Trash (T42, A560): each with what it held, who deleted it (an agent by
 * name) and its days left. Restore brings it back with its subfolders, into the folder it was
 * in, and puts back each note still where the delete left it.
 */
export function DeletedFolderList({
  folders,
  now,
  busy,
  folderName,
  onRestore,
}: {
  readonly folders: readonly TrashedFolder[];
  readonly now: number;
  readonly busy: boolean;
  readonly folderName: (id: string | null) => string;
  readonly onRestore: (folder: TrashedFolder) => void;
}) {
  if (folders.length === 0) return null;
  return (
    <ul className="trash-list" aria-label="Deleted folders" data-testid="trash-folders">
      {folders.map((folder) => {
        const left = trashDaysLeft(folder.deletedAt, now, FOLDER_TRASH_DAYS);
        return (
          <li key={folder.id} className="trash-item" data-folder-id={folder.id}>
            <div className="trash-info">
              <Icon name="folder" />
              <span className="trash-title">{folder.name}</span>
              <span className="muted">
                {folderContents(folder)} · Deleted {shortWhen(folder.deletedAt)} from{' '}
                {folderName(folder.parentId)}
                {folder.deletedBy ? (
                  <>
                    {' by '}
                    <DeletedByChip by={folder.deletedBy} />
                  </>
                ) : null}{' '}
                · {counted(left, 'day')} left
              </span>
            </div>
            <div className="trash-actions">
              <button
                type="button"
                className="btn"
                data-ui="item"
                data-event="trash.folder.restore"
                disabled={busy}
                aria-label={`Restore the folder ${folder.name}`}
                onClick={() => onRestore(folder)}
              >
                <Icon name="undo" />
                Restore
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Trash's folders, read from the workspace document (so offline too), and their Restore. */
export function DeletedFolders({ onStatus }: { readonly onStatus: (text: string) => void }) {
  const workspace = useWorkspace();
  const notes = useNotes();
  // Re-read on every change of the document, as the tree is.
  const { snapshot } = useWorkspaceState();
  const [now] = useState(() => Date.now());
  const folders = workspace.folderTrash();
  const folderName = (id: string | null) =>
    id === null
      ? 'the top level'
      : `“${snapshot.folders.find((folder) => folder.id === id)?.name ?? 'a deleted folder'}”`;
  return (
    <DeletedFolderList
      folders={folders}
      now={now}
      busy={false}
      folderName={folderName}
      onRestore={(folder) => {
        const result = workspace.restoreFolder(folder.id);
        // The notes that went to Trash with it come back into it (PEN-311 item 5).
        void restoreAll(result.trashedNotes, (id) => notes.restoreFromTrash(id)).then((back) =>
          onStatus(restoredMessage(folder.name, { ...result, notes: result.notes + back })),
        );
      }}
    />
  );
}

/** Brings notes back from Trash; how many came. One that won't (gone for good) stays. */
async function restoreAll(
  ids: readonly string[],
  restore: (id: string) => Promise<unknown>,
): Promise<number> {
  const results = await Promise.allSettled(ids.map((id) => restore(id)));
  return results.filter((result) => result.status === 'fulfilled').length;
}
