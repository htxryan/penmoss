import { Icon } from '@penmoss/ui/icons';
import { useCallback, useEffect, useState } from 'react';
import { useNoteList, useNotes } from '../notes/hooks';
import { RestoreNeedsFolder, type TrashEntry } from '../notes/trash';
import { FOLDER_TRASH_DAYS } from '@penmoss/model/workspace';
import { navigate, notePath } from '../router';
import { ConfirmBlock } from '../shell/ConfirmBlock';
import { FolderPicker } from '../workspace/FolderPicker';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { folderChoices } from '../workspace/model';
import { useFolderTree } from '../workspace/tree';
import { DeletedFolders } from './DeletedFolders';
import { deletedForGoodText } from './trashed';
import { displayTitle } from '@penmoss/core/titles';
import { shortWhen } from '@penmoss/core/words';
import { kindIcon, usePluginRegistry } from '../plugins/use-plugins';

/**
 * Trash (T21): deleted notes, newest first, from this device's copies, kept until deleted for
 * good (A828). Restore puts a note back in the folder it was deleted
 * from, with its id, so links to it still resolve; Delete for good removes it
 * from its git notebook, after Touch ID (D34, A828). Who deleted a note was
 * the server's to say, and went with it (T59, D49).
 */
export function TrashView() {
  const notes = useNotes();
  const registry = usePluginRegistry();
  const list = useNoteList(); // re-read when local records change
  const { snapshot } = useWorkspaceState();
  const workspace = useWorkspace();
  const foldersInTrash = workspace.folderTrash().length;
  const [entries, setEntries] = useState<TrashEntry[]>(() => notes.localTrash());
  const [confirming, setConfirming] = useState<string | null>(null);
  // A note with no safe place to come back to (T43 review B2): the person chooses.
  const [needsPlace, setNeedsPlace] = useState<{
    readonly id: string;
    readonly title: string;
  } | null>(null);
  const [picking, setPicking] = useState<{ readonly id: string; readonly title: string } | null>(
    null,
  );
  const pickerTree = useFolderTree(picking !== null)?.tree ?? null;
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(() => {
    void notes.trash().then((next) => {
      setEntries(next);
    });
  }, [notes]);
  useEffect(() => {
    reload();
  }, [reload, list]);

  const folderName = (entry: TrashEntry) => {
    if (entry.folderId === undefined) return null;
    if (entry.folderId === null) return 'the top level';
    return (
      snapshot.folders.find((folder) => folder.id === entry.folderId)?.name ?? 'a deleted folder'
    );
  };

  const run = async (id: string, work: () => Promise<string>) => {
    setBusy(id);
    setStatus(null);
    try {
      setStatus(await work());
    } catch (error) {
      if (error instanceof RestoreNeedsFolder) {
        const title = displayTitle(entries.find((entry) => entry.id === id)?.title);
        setNeedsPlace({ id, title });
      }
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
      setConfirming(null);
      reload();
    }
  };

  return (
    <section className="trash" aria-labelledby="trash-heading" data-testid="trash">
      <h2 id="trash-heading">Trash</h2>
      <p className="muted trash-lede">
        Deleted notes stay here until you delete them for good; deleted folders, for{' '}
        {FOLDER_TRASH_DAYS} days on this device.
      </p>
      <p className="trash-status" role="status" data-testid="trash-status">
        {status}
      </p>
      <DeletedFolders onStatus={setStatus} />
      {entries.length === 0 && foldersInTrash > 0 ? null : entries.length === 0 ? (
        <div className="empty-state compact" data-testid="trash-empty">
          <span className="empty-icon" aria-hidden="true">
            <Icon name="trash" size={28} />
          </span>
          <h3>Trash Is Empty</h3>
          <p>Nothing has been deleted lately.</p>
        </div>
      ) : (
        <ul className="trash-list" aria-label="Deleted notes">
          {entries.map((entry) => {
            const from = folderName(entry);
            const title = displayTitle(entry.title);
            return (
              <li key={entry.id} className="trash-item" data-note-id={entry.id}>
                <div className="trash-info">
                  <Icon name={kindIcon(entry.base ? 'base' : entry.item, registry)} />
                  <span className="trash-title">{title}</span>
                  <span className="muted">
                    Deleted {shortWhen(entry.deletedAt)}
                    {from ? ` from ${from}` : ''}
                    {' · kept until deleted for good'}
                  </span>
                </div>
                {confirming === entry.id ? (
                  <ConfirmBlock className="trash-actions" title="Delete for Good?">
                    <span className="trash-warning" data-testid="purge-warning">
                      It leaves this notebook on every device; the repository’s git history still
                      keeps its content.
                    </span>
                    <button
                      type="button"
                      className="btn danger-fill"
                      data-ui="submit"
                      data-event="trash.delete-for-good.confirm"
                      disabled={busy !== null}
                      onClick={() =>
                        void run(entry.id, async () => {
                          await notes.purgeFromTrash(entry.id);
                          return deletedForGoodText(entry.title);
                        })
                      }
                    >
                      <Icon name="trash" />
                      Delete for Good
                    </button>
                    <button
                      type="button"
                      className="btn quiet"
                      data-ui="dismiss"
                      data-event="trash.delete-for-good.cancel"
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </button>
                  </ConfirmBlock>
                ) : needsPlace?.id === entry.id ? (
                  <div
                    className="trash-actions trash-needs-place"
                    role="group"
                    aria-label={`Where to restore ${title}`}
                    data-testid="restore-needs-folder"
                  >
                    <button
                      type="button"
                      className="btn"
                      data-ui="item"
                      data-event="trash.choose-folder"
                      disabled={busy !== null}
                      onClick={() => setPicking({ id: entry.id, title })}
                    >
                      <Icon name="folder" />
                      Choose a Folder…
                    </button>
                    <button
                      type="button"
                      className="btn quiet"
                      data-ui="dismiss"
                      data-event="trash.choose-folder.cancel"
                      onClick={() => setNeedsPlace(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="trash-actions">
                    <button
                      type="button"
                      className="btn"
                      data-ui="item"
                      data-event="trash.restore"
                      disabled={busy !== null}
                      aria-label={`Restore ${title}`}
                      onClick={() =>
                        void run(entry.id, async () => {
                          await notes.restoreFromTrash(entry.id);
                          navigate(notePath(entry.id));
                          return `Restored “${title}”.`;
                        })
                      }
                    >
                      <Icon name="undo" />
                      Restore
                    </button>
                    <button
                      type="button"
                      className="btn quiet danger"
                      data-ui="item"
                      data-event="trash.delete-for-good"
                      disabled={busy !== null}
                      aria-label={`Delete ${title} for Good`}
                      onClick={() => setConfirming(entry.id)}
                    >
                      <Icon name="trash" />
                      Delete for Good
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {picking && pickerTree ? (
        <FolderPicker
          title={picking.title}
          choices={folderChoices(pickerTree)}
          currentId={undefined}
          onChoose={(folderId) => {
            const { id, title } = picking;
            setPicking(null);
            setNeedsPlace(null);
            void run(id, async () => {
              await notes.restoreFromTrash(id, { folderId });
              navigate(notePath(id));
              return `Restored “${title}”.`;
            });
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </section>
  );
}
