import type { FolderNode, WorkspaceTree } from '@penmoss/core/workspace';
import { displayTitle } from '@penmoss/core/titles';
import { counted } from '@penmoss/core/words';
import { FOLDER_TRASH_DAYS } from '@penmoss/model/workspace';
import { DescribeAllDialog } from '../ai-descriptions';
import type { NoteListEntry, Notes } from '../notes';
import { ConfirmDialog } from '../shell';
import type { GitSource } from '../sources';
import { TagNotesDialog, type TagNotesTarget } from '../tags';
import { FolderClashDialog, type ClashChoice } from './FolderClashDialog';
import { FolderKeysDialog } from './FolderKeysDialog';
import { MigrateKeysDialog } from './MigrateKeysDialog';
import { notesIn, rowKey, type MovePlan } from './model';
import type { Workspace } from './service';
import { itemsCount } from './transfer';
import { TransferPicker, type Transferring } from './TreeTransfer';

/** All modal dialogs opened from the folder tree, unified into one state slot. */
export type TreeDialog =
  | { readonly kind: 'delete'; readonly folderId: string }
  | { readonly kind: 'transfer'; readonly job: Transferring }
  | { readonly kind: 'describe'; readonly folder: FolderNode }
  | { readonly kind: 'keys'; readonly folder: FolderNode }
  | { readonly kind: 'migrateKeys'; readonly folder: FolderNode }
  | { readonly kind: 'tag'; readonly target: TagNotesTarget }
  | {
      readonly kind: 'clash';
      readonly plan: Extract<MovePlan, { type: 'move' }>;
      readonly existing: FolderNode;
    };

/** A folder's subfolders, at any depth. */
function countSubfolders(folder: FolderNode): number {
  return folder.folders.reduce((sum, sub) => sum + 1 + countSubfolders(sub), 0);
}

interface TreeDialogsProps {
  readonly dialog: TreeDialog | null;
  readonly onClose: () => void;
  readonly tree: WorkspaceTree;
  readonly workspace: Workspace;
  readonly notes: Notes;
  readonly noteList: readonly NoteListEntry[];
  readonly others: readonly GitSource[];
  readonly titleOf: (id: string) => string;
  readonly focusRow: (key: string) => void;
  readonly onRunTransfer: (
    job: Transferring,
    target: GitSource,
    folderId: string | null,
    tags: boolean,
  ) => void;
  readonly onResolveClash: (choice: ClashChoice) => void;
  readonly onApplyTag: (target: TagNotesTarget, tag: string) => Promise<void>;
  readonly onTrashFolder: (folder: FolderNode) => Promise<void>;
}

export function TreeDialogs({
  dialog,
  onClose,
  tree,
  workspace,
  notes,
  noteList,
  others,
  titleOf,
  focusRow,
  onRunTransfer,
  onResolveClash,
  onApplyTag,
  onTrashFolder,
}: TreeDialogsProps) {
  if (!dialog) return null;

  switch (dialog.kind) {
    case 'describe':
      return (
        <DescribeAllDialog
          name={dialog.folder.name}
          noteIds={notesIn(dialog.folder)}
          onClose={onClose}
        />
      );
    case 'keys': {
      const folder = dialog.folder;
      return (
        <FolderKeysDialog
          folderName={folder.name}
          currentPrefix={folder.keyPrefix ?? null}
          currentFloor={folder.keyFloor ?? 0}
          currentInherit={folder.keyInherit !== false}
          inheritedFrom={(() => {
            const parent = folder.parentId ? workspace.effectiveKeyConfig(folder.parentId) : null;
            if (!parent) return null;
            return {
              folderName: tree.byId.get(parent.folderId)?.name ?? 'Parent Folder',
              prefix: parent.config.prefix,
            };
          })()}
          nextPreview={(prefix, floor) => notes.nextKeyFor(prefix, floor).key}
          onSave={(config) => {
            workspace.setFolderKeys(folder.id, config);
            onClose();
          }}
          onCancel={onClose}
        />
      );
    }
    case 'migrateKeys': {
      const folder = dialog.folder;
      return (
        <MigrateKeysDialog
          folderName={folder.name}
          defaultPrefix={workspace.effectiveKeyConfig(folder.id)?.config.prefix ?? null}
          preview={(prefix) =>
            notes.migrateFolderKeys(folder.id, tree.byId, notesIn(folder), prefix, false)
          }
          onApply={async (prefix) => {
            const result = await notes.migrateFolderKeys(
              folder.id,
              tree.byId,
              notesIn(folder),
              prefix,
              true,
            );
            if (result.counterAction?.kind === 'raiseFloor') {
              workspace.raiseFolderKeyFloor(
                result.counterAction.folderId,
                result.counterAction.floor,
              );
            } else if (result.counterAction?.kind === 'setFolderKeys') {
              workspace.setFolderKeys(result.counterAction.folderId, result.counterAction.config);
            }
            onClose();
          }}
          onCancel={onClose}
        />
      );
    }
    case 'transfer': {
      const { job } = dialog;
      return (
        <TransferPicker
          job={job}
          others={others}
          title={
            job.items.length === 1
              ? job.items[0]!.kind === 'note'
                ? displayTitle(titleOf(job.items[0]!.id))
                : (tree.byId.get(job.items[0]!.id)?.name ?? 'Folder')
              : itemsCount(
                  job.items.filter((item) => item.kind === 'note').length,
                  job.items.filter((item) => item.kind === 'folder').length,
                )
          }
          onChoose={(target, folderId, tags) => onRunTransfer(job, target, folderId, tags)}
          onClose={() => {
            onClose();
            focusRow(job.rowKey);
          }}
        />
      );
    }
    case 'clash':
      return (
        <FolderClashDialog
          name={dialog.existing.name}
          destination={
            dialog.plan.parentId === null
              ? 'the top level'
              : `“${tree.byId.get(dialog.plan.parentId)?.name ?? 'Folder'}”`
          }
          taken={(dialog.plan.parentId === null
            ? tree.folders
            : (tree.byId.get(dialog.plan.parentId)?.folders ?? [])
          ).map((folder) => folder.name)}
          onChoose={onResolveClash}
          onCancel={() => {
            const item = dialog.plan.item;
            onClose();
            focusRow(rowKey(item));
          }}
        />
      );
    case 'tag':
      return (
        <TagNotesDialog
          target={dialog.target}
          tagsOf={(id) => noteList.find((entry) => entry.id === id)?.tags ?? []}
          allNotes={noteList.map((entry) => entry.tags)}
          onApply={(tag) => onApplyTag(dialog.target, tag)}
          onCancel={onClose}
        />
      );
    case 'delete': {
      const deletingNode = tree.byId.get(dialog.folderId);
      if (!deletingNode) return null;
      return (
        <ConfirmDelete
          folder={deletingNode}
          onCancel={() => {
            onClose();
            focusRow(rowKey({ kind: 'folder', id: deletingNode.id }));
          }}
          onConfirm={() => {
            onClose();
            void onTrashFolder(deletingNode);
          }}
        />
      );
    }
  }
}

function ConfirmDelete({
  folder,
  onConfirm,
  onCancel,
}: {
  folder: FolderNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const notes = notesIn(folder).length;
  const subfolders = countSubfolders(folder);
  const parts = [
    ...(subfolders > 0 ? [counted(subfolders, 'subfolder')] : []),
    ...(notes > 0 ? [counted(notes, 'note')] : []),
  ];
  return (
    <ConfirmDialog
      title={`Move “${folder.name}” to Trash?`}
      onCancel={onCancel}
      onSubmit={onConfirm}
    >
      <p>
        {parts.length > 0 ? `It and its ${parts.join(' and ')} go to Trash. ` : ''}Restoring it from
        Trash, for {FOLDER_TRASH_DAYS} days, brings them back.
      </p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="tree.delete-folder.cancel"
          onClick={onCancel}
          autoFocus
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn danger-fill"
          data-ui="submit"
          data-event="tree.delete-folder.confirm"
        >
          Move to Trash
        </button>
      </div>
    </ConfirmDialog>
  );
}
