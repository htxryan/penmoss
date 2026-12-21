import type { RefObject } from 'react';
import { Icon } from '@penmoss/ui/icons';
import type { KindManifest } from '@penmoss/plugins';
import type { FolderNode, WorkspaceTree } from '@penmoss/core/workspace';
import {
  MAX_BOOKMARKS,
  findBookmark,
  newBookmarkId,
  type Bookmark,
} from '@penmoss/core/quick-access';
import { randomNoteOf } from '../composer';
import { IconMenuItems } from '../icons';
import { COPIED_AGENT_REFERENCE } from '../notes';
import { REVEAL, hasTabs, navigate, notePath, openPath } from '../router';
import { ContextMenu, MenuItem, OpenNoteItems, SubMenu } from '../shell';
import { useBookmarks, useQuickAccess } from '../sidebar';
import { useSource } from '../sources';
import { showToast, type ToastTone } from '../toasts';
import { openNoteWindow } from '../window';
import { notesIn, type ItemRef } from './model';
import { NewMenuItems } from './NewMenuItems';
import { notesLabel, notesNamed } from './selection';
import type { Workspace } from './service';
import { itemsCount } from './transfer';
import type { MenuState } from './tree-selection';
import { TransferButtons, TransferMenuItems } from './TreeTransfer';
import type { TreeDialog } from './TreeDialogs';

/** A folder as a Quick Access bookmark (PEN-370). */
const folderBookmark = (folderId: string): Bookmark => ({
  kind: 'folder',
  id: newBookmarkId('folder'),
  folderId,
});

const AI_CHOICES: readonly { readonly value: 'inherit' | 'on' | 'off'; readonly label: string }[] =
  [
    { value: 'inherit', label: 'Inherit' },
    { value: 'on', label: 'On' },
    { value: 'off', label: 'Off' },
  ];

export interface NewMenuState {
  readonly folderId: string;
  readonly x: number;
  readonly y: number;
}

interface TreeMenusProps {
  readonly menu: MenuState | null;
  readonly newMenu: NewMenuState | null;
  readonly newMenuAnchor: RefObject<HTMLButtonElement | null>;
  readonly tree: WorkspaceTree;
  readonly workspace: Workspace;
  readonly keysOn: boolean;
  readonly hasOthers: boolean;
  readonly guidedNewBase: boolean;
  readonly titleOf: (id: string) => string;
  readonly folderOfNote: (id: string) => string | null;
  readonly say: (text: string, tone?: ToastTone) => void;
  readonly copyAgentReference: (id: string) => Promise<boolean>;
  readonly onCloseMenu: () => void;
  readonly onClearMenu: () => void;
  readonly onCloseNewMenu: () => void;
  readonly onOpenDialog: (dialog: TreeDialog) => void;
  readonly onStartFolderRename: (id: string) => void;
  readonly onStartNoteRename: (id: string) => void;
  readonly onDuplicate: (id: string) => void;
  readonly onAskTransfer: (items: readonly ItemRef[], mode: 'move' | 'copy') => void;
  readonly onNewNoteIn: (id: string | null) => void;
  readonly onNewBaseIn: (id: string) => void;
  readonly onNewItemIn: (id: string, pluginId: string, kind: KindManifest) => void;
  readonly onNewFolderIn: (id: string | null) => void;
  readonly onMoveSelected: (ids: readonly string[]) => void;
  readonly onTagNotes: (
    mode: 'add' | 'remove',
    ids: readonly string[],
    folder: FolderNode | null,
  ) => void;
  readonly onTrashNotes: (ids: readonly string[]) => void;
}

export function TreeMenus({
  menu,
  newMenu,
  newMenuAnchor,
  tree,
  workspace,
  keysOn,
  hasOthers,
  guidedNewBase,
  titleOf,
  folderOfNote,
  say,
  copyAgentReference,
  onCloseMenu,
  onClearMenu,
  onCloseNewMenu,
  onOpenDialog,
  onStartFolderRename,
  onStartNoteRename,
  onDuplicate,
  onAskTransfer,
  onNewNoteIn,
  onNewBaseIn,
  onNewItemIn,
  onNewFolderIn,
  onMoveSelected,
  onTagNotes,
  onTrashNotes,
}: TreeMenusProps) {
  const quickAccess = useQuickAccess();
  const bookmarks = useBookmarks();

  return (
    <>
      {menu ? (
        <ContextMenu
          label={
            menu.target.kind === 'notes'
              ? notesLabel(menu.target.ids.map(titleOf))
              : menu.target.kind === 'items'
                ? itemsCount(
                    menu.target.items.filter((item) => item.kind === 'note').length,
                    menu.target.items.filter((item) => item.kind === 'folder').length,
                  )
                : `Folder ${tree.byId.get(menu.target.id)?.name ?? ''}`
          }
          caption={
            // Several notes: named, as some may be scrolled out of sight (review S1).
            menu.target.kind === 'notes' && menu.target.ids.length > 1
              ? notesNamed(menu.target.ids.map(titleOf))
              : undefined
          }
          x={menu.x}
          y={menu.y}
          onClose={onCloseMenu}
        >
          {menu.target.kind === 'items' ? (
            <TransferMenuItems
              items={menu.target.items}
              canTransfer={hasOthers}
              onTransfer={onAskTransfer}
            />
          ) : menu.target.kind === 'notes' ? (
            <NoteMenuItems
              ids={menu.target.ids}
              onDuplicate={onDuplicate}
              onTransfer={
                hasOthers
                  ? (ids, mode) =>
                      onAskTransfer(
                        ids.map((id) => ({ kind: 'note', id })),
                        mode,
                      )
                  : null
              }
              // Beside the note: in its folder (T53 item 12).
              onNewNote={(id) => onNewNoteIn(folderOfNote(id))}
              onNewFolder={(id) => onNewFolderIn(folderOfNote(id))}
              onWindow={(id) => {
                onCloseMenu();
                openNoteWindow(id);
              }}
              onTab={
                hasTabs()
                  ? (id) => {
                      onCloseMenu();
                      openPath(notePath(id), 'background', REVEAL);
                    }
                  : null
              }
              onCopyReference={(id) => {
                onCloseMenu();
                void copyAgentReference(id).then((done) =>
                  // The same words as the note's status, with no full stop (T52).
                  say(
                    done ? COPIED_AGENT_REFERENCE : 'Could not copy the agent reference',
                    done ? 'done' : 'error',
                  ),
                );
              }}
              quickAccess={quickAccess.canChange ? quickAccess.pinned : null}
              onPin={(id) => {
                onCloseMenu();
                if (!quickAccess.toggle(id))
                  say(
                    `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to pin this note.`,
                    'error',
                  );
              }}
              onRename={(id) => {
                onClearMenu();
                onStartNoteRename(id);
              }}
              onMove={onMoveSelected}
              onTag={(mode, ids) => onTagNotes(mode, ids, null)}
              onTrash={onTrashNotes}
              onClose={onCloseMenu}
            />
          ) : (
            <FolderMenuItems
              id={menu.target.id}
              bookmarked={
                bookmarks.canChange
                  ? findBookmark(bookmarks.list, folderBookmark(menu.target.id)) !== null
                  : null
              }
              onBookmark={(id) => {
                onClearMenu();
                const found = findBookmark(bookmarks.list, folderBookmark(id));
                if (found) bookmarks.remove(found.id);
                else if (!bookmarks.add(folderBookmark(id)))
                  say(
                    `Quick Access is full: it holds ${MAX_BOOKMARKS} bookmarks. Remove one to add this folder.`,
                    'error',
                  );
              }}
              ai={tree.byId.get(menu.target.id)?.aiDescription ?? 'inherit'}
              onAi={(id, value) => {
                onClearMenu();
                workspace.setFolderAiDescription(id, value);
              }}
              onDescribeAll={(id) => {
                onClearMenu();
                const folder = tree.byId.get(id);
                if (folder) onOpenDialog({ kind: 'describe', folder });
              }}
              onKeys={
                keysOn
                  ? (id) => {
                      onClearMenu();
                      const folder = tree.byId.get(id);
                      if (folder) onOpenDialog({ kind: 'keys', folder });
                    }
                  : undefined
              }
              onMigrateKeys={
                keysOn
                  ? (id) => {
                      onClearMenu();
                      const folder = tree.byId.get(id);
                      if (folder) onOpenDialog({ kind: 'migrateKeys', folder });
                    }
                  : undefined
              }
              onNewNote={onNewNoteIn}
              onNewBase={onNewBaseIn}
              onNewItem={onNewItemIn}
              guidedNewBase={guidedNewBase}
              onNewFolder={onNewFolderIn}
              onTransfer={
                hasOthers ? (id, mode) => onAskTransfer([{ kind: 'folder', id }], mode) : null
              }
              onRename={(id) => {
                onClearMenu();
                onStartFolderRename(id);
              }}
              onTag={(mode, id) => {
                const folder = tree.byId.get(id);
                if (folder) onTagNotes(mode, notesIn(folder), folder);
              }}
              onDelete={(id) => {
                onClearMenu();
                onOpenDialog({ kind: 'delete', folderId: id });
              }}
              onClose={onCloseMenu}
            />
          )}
        </ContextMenu>
      ) : null}
      {newMenu ? (
        <ContextMenu
          label={`New in ${tree.byId.get(newMenu.folderId)?.name ?? 'Folder'}`}
          x={newMenu.x}
          y={newMenu.y}
          anchor={newMenuAnchor}
          onClose={onCloseNewMenu}
        >
          <NewMenuItems
            scope="folder"
            testId="folder-new"
            guidedNewBase={guidedNewBase}
            onNewNote={() => onNewNoteIn(newMenu.folderId)}
            onNewBase={() => onNewBaseIn(newMenu.folderId)}
            onNewItem={(pluginId, kind) => onNewItemIn(newMenu.folderId, pluginId, kind)}
            onNewFolder={() => onNewFolderIn(newMenu.folderId)}
            folderId={newMenu.folderId}
          />
        </ContextMenu>
      ) : null}
    </>
  );
}

/** The context menu's items for one note or several (A570). */
function NoteMenuItems({
  ids,
  onDuplicate,
  onTransfer,
  onNewNote,
  onNewFolder,
  onWindow,
  onTab,
  onCopyReference,
  quickAccess,
  onPin,
  onRename,
  onMove,
  onTag,
  onTrash,
  onClose,
}: {
  ids: readonly string[];
  onDuplicate: (id: string) => void;
  onTransfer: ((ids: readonly string[], mode: 'move' | 'copy') => void) | null;
  onNewNote: (id: string) => void;
  onNewFolder: (id: string) => void;
  onWindow: (id: string) => void;
  onTab: ((id: string) => void) | null;
  onCopyReference: (id: string) => void;
  quickAccess: ((id: string) => boolean) | null;
  onPin: (id: string) => void;
  onRename: (id: string) => void;
  onMove: (ids: readonly string[]) => void;
  onTag: (mode: 'add' | 'remove', ids: readonly string[]) => void;
  onTrash: (ids: readonly string[]) => void;
  onClose: () => void;
}) {
  const several = ids.length > 1;
  const only = several ? null : (ids[0] ?? null);
  return (
    <>
      {only ? (
        <>
          {/* The open group leads, then New's Note and Folder (Ryan, A1571; PEN-341). */}
          <OpenNoteItems
            testIdPrefix="note"
            onTab={onTab ? () => onTab(only) : null}
            onWindow={() => onWindow(only)}
          />
          <SubMenu icon="plus" label="New" data-testid="note-new" data-event="tree.note-menu.new">
            <MenuItem
              icon="file"
              data-testid="note-new-note"
              data-event="tree.note-menu.new-note"
              onClick={() => onNewNote(only)}
            >
              Note
            </MenuItem>
            <MenuItem
              icon="folderPlus"
              data-testid="note-new-folder"
              data-event="tree.note-menu.new-folder"
              onClick={() => onNewFolder(only)}
            >
              Folder
            </MenuItem>
          </SubMenu>
          <div className="menu-sep" role="separator" />
          <MenuItem
            icon="agentRef"
            onClick={() => onCopyReference(only)}
            data-testid="note-menu-copy-agent-reference"
            data-event="tree.note-menu.copy-agent-reference"
          >
            Copy Agent Reference
          </MenuItem>
          <MenuItem
            icon="pin"
            data-testid="note-menu-quick-access"
            data-event={
              quickAccess?.(only)
                ? 'tree.note-menu.quick-access.unpin'
                : 'tree.note-menu.quick-access.pin'
            }
            disabled={quickAccess === null}
            onClick={() => onPin(only)}
          >
            {quickAccess?.(only) ? 'Unpin from Quick Access' : 'Pin to Quick Access'}
          </MenuItem>
          <div className="menu-sep" role="separator" />
          <MenuItem
            icon="pencil"
            data-testid="note-menu-rename"
            data-event="tree.note-menu.rename"
            onClick={() => onRename(only)}
          >
            Rename
          </MenuItem>
          <MenuItem
            icon="copy"
            data-testid="note-menu-duplicate"
            data-event="tree.note-menu.duplicate"
            onClick={() => onDuplicate(only)}
          >
            Duplicate
          </MenuItem>
          <IconMenuItems
            target="note"
            id={only}
            testIdPrefix="note-menu"
            separated={false}
            onDone={onClose}
          />
        </>
      ) : null}
      <MenuItem icon="folder" data-event="tree.note-menu.move" onClick={() => onMove(ids)}>
        {several ? `Move ${ids.length} Notes…` : 'Move to Folder…'}
      </MenuItem>
      {onTransfer ? (
        <TransferButtons
          noun={several ? `${ids.length} Notes` : null}
          onTransfer={(mode) => onTransfer(ids, mode)}
        />
      ) : null}
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="hash"
        data-testid="note-menu-add-tag"
        data-event="tree.note-menu.add-tag"
        onClick={() => onTag('add', ids)}
      >
        Add Tag…
      </MenuItem>
      <MenuItem
        icon="hash"
        data-testid="note-menu-remove-tag"
        data-event="tree.note-menu.remove-tag"
        onClick={() => onTag('remove', ids)}
      >
        Remove Tag…
      </MenuItem>
      <div className="menu-sep" role="separator" />
      <MenuItem icon="trash" danger data-event="tree.note-menu.trash" onClick={() => onTrash(ids)}>
        {several ? `Move ${ids.length} Notes to Trash` : 'Move to Trash'}
      </MenuItem>
    </>
  );
}

/**
 * The context menu's items for a folder (A570): New Note Here (T52) and New Folder Here (T53),
 * the row's Rename and Delete.
 */
function FolderMenuItems({
  id,
  bookmarked,
  onBookmark,
  ai,
  onAi,
  onDescribeAll,
  onKeys,
  onMigrateKeys,
  onNewNote,
  onNewBase,
  onNewItem,
  guidedNewBase,
  onNewFolder,
  onTransfer,
  onRename,
  onTag,
  onDelete,
  onClose,
}: {
  id: string;
  ai: 'inherit' | 'on' | 'off';
  onAi: (id: string, value: 'inherit' | 'on' | 'off') => void;
  onDescribeAll: (id: string) => void;
  onKeys?: ((id: string) => void) | undefined;
  onMigrateKeys?: ((id: string) => void) | undefined;
  onNewNote: (id: string) => void;
  onNewBase: (id: string) => void;
  onNewItem: (id: string, pluginId: string, kind: KindManifest) => void;
  guidedNewBase: boolean;
  onNewFolder: (id: string) => void;
  onTransfer: ((id: string, mode: 'move' | 'copy') => void) | null;
  onRename: (id: string) => void;
  onTag: (mode: 'add' | 'remove', id: string) => void;
  onDelete: (id: string) => void;
  bookmarked: boolean | null;
  onBookmark: (id: string) => void;
  onClose: () => void;
}) {
  const source = useSource();
  return (
    <>
      {/* One New, its flyout every kind of thing the folder can hold (PEN-341). */}
      <SubMenu icon="plus" label="New" data-testid="folder-new" data-event="tree.folder-menu.new">
        <NewMenuItems
          scope="folder"
          testId="folder-new"
          guidedNewBase={guidedNewBase}
          onNewNote={() => onNewNote(id)}
          onNewBase={() => onNewBase(id)}
          onNewItem={(pluginId, kind) => onNewItem(id, pluginId, kind)}
          onNewFolder={() => onNewFolder(id)}
          folderId={id}
        />
      </SubMenu>
      {onTransfer ? (
        <>
          <div className="menu-sep" role="separator" />
          <TransferButtons noun={null} onTransfer={(mode) => onTransfer(id, mode)} />
        </>
      ) : null}
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="pin"
        data-testid="folder-menu-quick-access"
        data-event={
          bookmarked ? 'tree.folder-menu.quick-access.unpin' : 'tree.folder-menu.quick-access.pin'
        }
        disabled={bookmarked === null}
        onClick={() => onBookmark(id)}
      >
        {bookmarked ? 'Remove from Quick Access' : 'Add to Quick Access'}
      </MenuItem>
      {/* Open Random Note in the folder and its subfolders (PEN-373). */}
      <MenuItem
        icon="file"
        data-testid="folder-menu-random"
        data-event="tree.folder-menu.random-note"
        onClick={() => {
          const note = source ? randomNoteOf(source, { folderId: id }) : null;
          if (note) navigate(notePath(note));
          else
            showToast({
              text: 'No note in this folder yet.',
              tone: 'error',
              testId: 'random-none',
            });
        }}
      >
        Open Random Note
      </MenuItem>
      <div className="menu-sep" role="separator" />
      {/* AI Descriptions for the folder and the folders in it (PEN-161), and Describe Notes Now. */}
      <p className="menu-caption" aria-hidden="true">
        AI Descriptions
      </p>
      {AI_CHOICES.map((choice) => (
        <button
          key={choice.value}
          type="button"
          role="menuitemradio"
          aria-checked={ai === choice.value}
          tabIndex={-1}
          className="menu-item"
          data-ui="item"
          data-event="folder.ai.mode"
          data-testid={`folder-ai-${choice.value}`}
          onClick={() => onAi(id, choice.value)}
        >
          <span className="menu-check" aria-hidden="true">
            {ai === choice.value ? <Icon name="check" /> : null}
          </span>
          <span className="menu-label">{choice.label}</span>
        </button>
      ))}
      <MenuItem
        icon="sparkle"
        data-testid="folder-describe-all"
        data-event="folder.ai.describe-all"
        onClick={() => onDescribeAll(id)}
      >
        Describe Notes Now…
      </MenuItem>
      {onKeys && onMigrateKeys ? (
        <>
          <div className="menu-sep" role="separator" />
          <MenuItem
            icon="hash"
            data-testid="folder-menu-keys"
            data-event="tree.folder-menu.keys"
            onClick={() => onKeys(id)}
          >
            Key Counter…
          </MenuItem>
          <MenuItem
            icon="hash"
            data-testid="folder-menu-migrate-keys"
            data-event="tree.folder-menu.migrate-keys"
            onClick={() => onMigrateKeys(id)}
          >
            Migrate Keys from Titles…
          </MenuItem>
        </>
      ) : null}
      <div className="menu-sep" role="separator" />
      {/* The menu's own icon size, on its items' column; the row's 14px one sat 2px short (A988). */}
      <MenuItem icon="pencil" data-event="tree.folder-menu.rename" onClick={() => onRename(id)}>
        Rename
      </MenuItem>
      <IconMenuItems
        target="folder"
        id={id}
        testIdPrefix="folder-menu"
        separated={false}
        onDone={onClose}
      />
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="hash"
        data-testid="folder-menu-add-tag"
        data-event="tree.folder-menu.add-tag"
        onClick={() => onTag('add', id)}
      >
        Add Tag…
      </MenuItem>
      <MenuItem
        icon="hash"
        data-testid="folder-menu-remove-tag"
        data-event="tree.folder-menu.remove-tag"
        onClick={() => onTag('remove', id)}
      >
        Remove Tag…
      </MenuItem>
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="trash"
        danger
        data-event="tree.folder-menu.delete"
        onClick={() => onDelete(id)}
      >
        Move to Trash…
      </MenuItem>
    </>
  );
}
