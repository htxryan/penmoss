import type { ReactNode, RefObject } from 'react';
import { ariaKeyShortcuts } from '@penmoss/editor/keys';
import { useVirtualWindow } from '../shell';
import { rowKey, type Row } from './model';
import type { DropHint } from './tree-drop';
import { EmptyFolderRow, FolderTreeRow, NewFolderRow, NoteTreeRow, type RowPlace } from './TreeRow';
import type { FolderDraft } from './use-folder-tree-actions';

/** The new folder's row while its name is typed. */
const DRAFT_KEY = 'draft';

interface UseVirtualTreeRowsOptions {
  readonly treeRef: RefObject<HTMLDivElement | null>;
  readonly rows: readonly Row[];
  readonly focusKey: string | null;
  readonly activeId: string | null;
  readonly current: string | null;
  readonly folderOfNote: (id: string) => string | null;
  readonly renameKeys: readonly string[];
  readonly deleteKeys: readonly string[];
  readonly dropHint: DropHint;
  readonly draggingKeys: ReadonlySet<string>;
  readonly draft: FolderDraft | null;
  readonly renamingNote: string | null;
  readonly pickedFolders: readonly string[];
  readonly selected: readonly string[];
  readonly newMenuFolderId: string | null;
  readonly commitDraft: (name: string) => void;
  readonly cancelDraft: () => void;
  readonly commitNoteRename: (id: string, name: string) => void;
  readonly cancelNoteRename: () => void;
  readonly rowNewMenu: (folderId: string, button: HTMLButtonElement) => void;
}

export function useVirtualTreeRows({
  treeRef,
  rows,
  focusKey,
  activeId,
  current,
  folderOfNote,
  renameKeys,
  deleteKeys,
  dropHint,
  draggingKeys,
  draft,
  renamingNote,
  pickedFolders,
  selected,
  newMenuFolderId,
  commitDraft,
  cancelDraft,
  commitNoteRename,
  cancelNoteRename,
  rowNewMenu,
}: UseVirtualTreeRowsOptions): ReactNode[] {
  const tabStop = rows.some((row) => row.key === focusKey) ? focusKey : (rows[0]?.key ?? null);
  const folderKeys = ariaKeyShortcuts([...renameKeys, ...deleteKeys]);
  const place = (row: Row, activeGuideDepth: number | undefined): RowPlace => ({
    drop:
      dropHint !== null && dropHint !== 'root' && dropHint.key === row.key
        ? dropHint.zone
        : undefined,
    dragging: draggingKeys.has(row.key),
    activeGuideDepth,
    tabStop: row.key === tabStop,
    draggable: draft === null && renamingNote === null,
  });

  // The folder whose vertical indent guide highlights across its open subtree (VS Code style).
  const activeSubtreeFolderId = current ?? (activeId !== null ? folderOfNote(activeId) : null);
  let activeScopeLevel: number | null = null;
  const activeGuideDepthNow = () => (activeScopeLevel !== null ? activeScopeLevel - 1 : undefined);

  // Every row as something to draw, so only those that show are (A1793, virtual-rows.ts).
  const items: Array<{ readonly key: string; readonly draw: () => ReactNode }> = [];
  const draftRow = (
    parentId: string | null,
    level: number,
    activeGuideDepth: number | undefined,
  ) => {
    if (draft?.mode === 'create' && draft.parentId === parentId) {
      items.push({
        key: DRAFT_KEY,
        draw: () => (
          <NewFolderRow
            key={DRAFT_KEY}
            level={level}
            activeGuideDepth={activeGuideDepth}
            onCommit={commitDraft}
            onCancel={cancelDraft}
          />
        ),
      });
    }
  };
  draftRow(null, 1, undefined);
  for (const row of rows) {
    if (activeScopeLevel !== null && row.level <= activeScopeLevel) {
      activeScopeLevel = null;
    }
    const rowGuideDepth = activeGuideDepthNow();
    if (row.kind === 'folder') {
      const rowPlace = place(row, rowGuideDepth);
      items.push({
        key: row.key,
        draw: () => (
          <FolderTreeRow
            key={row.key}
            row={row}
            place={rowPlace}
            picked={pickedFolders.includes(row.id)}
            chosen={row.id === current}
            menuOpen={newMenuFolderId === row.id}
            keyShortcuts={folderKeys}
            renaming={draft?.mode === 'rename' && draft.id === row.id}
            onRename={commitDraft}
            onCancelRename={cancelDraft}
            onNewMenu={rowNewMenu}
          />
        ),
      });
      if (row.id === activeSubtreeFolderId) {
        activeScopeLevel = row.level;
      }
      const childGuideDepth = activeGuideDepthNow();
      draftRow(row.id, row.level + 1, childGuideDepth);
      // An open folder with nothing in it says so (#231), where its first row would be.
      if (
        row.expanded &&
        !row.hasChildren &&
        !(draft?.mode === 'create' && draft.parentId === row.id)
      ) {
        const key = `${row.key}:empty`;
        items.push({
          key,
          draw: () => (
            <EmptyFolderRow
              key={key}
              folderId={row.id}
              level={row.level + 1}
              activeGuideDepth={childGuideDepth}
            />
          ),
        });
      }
    } else {
      const rowPlace = place(row, rowGuideDepth);
      items.push({
        key: row.key,
        draw: () => (
          <NoteTreeRow
            key={row.key}
            row={row}
            place={rowPlace}
            selected={selected.includes(row.id)}
            open={row.id === activeId}
            renaming={renamingNote === row.id}
            onRename={(name) => commitNoteRename(row.id, name)}
            onCancelRename={cancelNoteRename}
          />
        ),
      });
    }
  }
  // Drawn wherever they are: focus and the keys go on from the tab stop, the open note's row is
  // scrolled to, and any row renamed or dragged must not go while it is.
  const pinnedKeys = new Set(
    [
      tabStop,
      activeId === null ? null : rowKey({ kind: 'note', id: activeId }),
      renamingNote === null ? null : rowKey({ kind: 'note', id: renamingNote }),
      draft?.mode === 'rename' ? rowKey({ kind: 'folder', id: draft.id }) : null,
      draft?.mode === 'create' ? DRAFT_KEY : null,
      ...draggingKeys,
    ].filter((key): key is string => key !== null),
  );
  const pinned: number[] = [];
  items.forEach((item, index) => {
    if (pinnedKeys.has(item.key)) pinned.push(index);
  });
  const { spans, rowHeight } = useVirtualWindow({
    mode: 'ancestor',
    ref: treeRef,
    count: items.length,
    rowSelector: '.tree-row',
    pinned,
  });
  const content: ReactNode[] = [];
  let drawnTo = 0;
  const gap = (to: number) => {
    if (to > drawnTo) {
      content.push(
        <div
          key={`gap:${drawnTo}`}
          className="tree-gap"
          style={{ height: (to - drawnTo) * rowHeight }}
          aria-hidden="true"
        />,
      );
    }
  };
  for (const span of spans) {
    gap(span.from);
    for (let index = span.from; index < span.to; index++) content.push(items[index]!.draw());
    drawnTo = span.to;
  }
  gap(items.length);
  return content;
}
