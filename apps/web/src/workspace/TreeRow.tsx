/**
 * The folder tree's rows (T7): a folder, a note, the new folder's name field and an open empty
 * folder's "Empty". Each row is a WAI-ARIA treeitem keyed by `data-key`; the tree handles their
 * events once, on itself (FolderTree.tsx), and finds them with tree-dom.ts.
 */
import { Icon } from '@penmoss/ui/icons';
import { memo, useRef, type CSSProperties } from 'react';
import { notePath } from '../router';
import { SORT_LABELS, type DropZone, type FolderRow, type NoteRow, type Row } from './model';
import { addressOf } from '../address';
import { plugins } from '../plugins/service';
import { ItemIcon } from '../plugins/ItemIcons';
import { kindIcon, usePluginRegistry } from '../plugins/use-plugins';

const depth = (level: number) => ({ '--depth': level - 1 }) as CSSProperties;

/** Each field the same: rows and places are made again whenever the tree is. */
function shallowSame(a: object, b: object): boolean {
  const keys = Object.keys(b);
  return (
    Object.keys(a).length === keys.length &&
    keys.every((key) => (a as Record<string, unknown>)[key] === (b as Record<string, unknown>)[key])
  );
}

/**
 * A row draws again only when what it shows changed (A1788): its row and place field by field, the
 * rest as they are. A row being renamed always draws; otherwise its rename callbacks go unused, so
 * a new one (they close over the tree's state) is no change.
 */
function sameRow<
  P extends { readonly row: Row; readonly place: RowPlace; readonly renaming: boolean },
>(a: P, b: P): boolean {
  if (a.renaming || b.renaming) return false;
  return (Object.keys(b) as (keyof P & string)[]).every((key) =>
    key === 'row' || key === 'place'
      ? shallowSame(a[key] as object, b[key] as object)
      : key === 'onRename' || key === 'onCancelRename' || a[key] === b[key],
  );
}

/** What every row has: where a drag would drop on it, drag dimming, active guide, and tab stop. */
export interface RowPlace {
  /** The drop hint on this row, if a drag is over it. */
  readonly drop: DropZone | undefined;
  /** True while this row is currently being dragged. */
  readonly dragging: boolean;
  /** 0-based ancestor depth whose vertical indent guide is active, if any. */
  readonly activeGuideDepth: number | undefined;
  /** The tree's one tab stop is this row. */
  readonly tabStop: boolean;
  /** False while a name is typed in the tree. */
  readonly draggable: boolean;
}

function rowAttributes(row: Row, place: RowPlace) {
  return {
    'data-key': row.key,
    'data-drop': place.drop,
    'data-dragging': place.dragging ? 'true' : undefined,
    role: 'treeitem',
    'aria-level': row.level,
    'aria-setsize': row.setSize,
    'aria-posinset': row.posInSet,
    tabIndex: place.tabStop ? 0 : -1,
    draggable: place.draggable,
    style: depth(row.level),
  };
}

/** Vertical indent guide lines aligned under each ancestor folder's twisty chevron. */
function TreeGuides({
  level,
  activeGuideDepth,
}: {
  readonly level: number;
  readonly activeGuideDepth?: number | undefined;
}) {
  const count = level - 1;
  if (count <= 0) return null;
  const guides = [];
  for (let d = 0; d < count; d += 1) {
    guides.push(
      <span
        key={d}
        className="tree-guide"
        data-active={d === activeGuideDepth ? 'true' : undefined}
        style={{ '--guide': d } as CSSProperties}
      />,
    );
  }
  return (
    <span className="tree-guides" aria-hidden="true">
      {guides}
    </span>
  );
}

export const FolderTreeRow = memo(function FolderTreeRow({
  row,
  place,
  picked,
  chosen,
  menuOpen,
  keyShortcuts,
  renaming,
  onRename,
  onCancelRename,
  onNewMenu,
}: {
  row: FolderRow;
  place: RowPlace;
  /** Picked with Shift- or ⌘-click (T68, #230). */
  picked: boolean;
  /** The folder new notes and folders go into. */
  chosen: boolean;
  /** This folder's + New menu is open. */
  menuOpen: boolean;
  keyShortcuts: string;
  /** Its name is being edited in place. */
  renaming: boolean;
  onRename: (name: string) => void;
  onCancelRename: () => void;
  /** Opens the New menu for this folder, anchored to its + button: one function for every row (A1788). */
  onNewMenu: (folderId: string, button: HTMLButtonElement) => void;
}) {
  return (
    <div
      {...rowAttributes(row, place)}
      className="tree-row folder-row"
      data-event="tree.toggle"
      data-picked={picked ? '' : undefined}
      data-menu-open={menuOpen ? '' : undefined}
      aria-label={row.name}
      aria-expanded={row.expanded}
      aria-selected={chosen}
      aria-keyshortcuts={keyShortcuts || undefined}
    >
      <TreeGuides level={row.level} activeGuideDepth={place.activeGuideDepth} />
      <span className="twisty" data-open={row.expanded} aria-hidden="true">
        <ChevronIcon />
      </span>
      <ItemIcon target="folder" id={row.id} size={14} className="tree-icon" />
      {renaming ? (
        <NameInput
          label={`Rename folder ${row.name}`}
          initial={row.name}
          onCommit={onRename}
          onCancel={onCancelRename}
        />
      ) : (
        <span className="tree-label">{row.name}</span>
      )}
      {row.keyPrefix && !renaming ? (
        <span className="pm-key-chip" data-testid="folder-key-prefix">
          {row.keyPrefix}
        </span>
      ) : null}
      {row.sortMode !== 'manual' && !renaming ? (
        <span className="sort-badge">{SORT_LABELS[row.sortMode]}</span>
      ) : null}
      {renaming ? null : (
        <span className="row-actions row-end">
          {/* Opens the dynamic New menu for this folder (Note, Base, plugin kinds, Folder).
              Rename and Delete stay in its right-click menu (Quanta feedback 2, A1120). */}
          <button
            type="button"
            tabIndex={-1}
            className="icon-btn"
            data-ui="menu"
            data-event="tree.folder-row.new"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`New in ${row.name}`}
            data-tip="New Here"
            data-testid="folder-row-new"
            onClick={(event) => onNewMenu(row.id, event.currentTarget)}
          >
            <PlusIcon />
          </button>
        </span>
      )}
    </div>
  );
}, sameRow);

export const NoteTreeRow = memo(function NoteTreeRow({
  row,
  place,
  selected,
  open,
  renaming,
  onRename,
  onCancelRename,
}: {
  row: NoteRow;
  place: RowPlace;
  selected: boolean;
  /** The open note. */
  open: boolean;
  /** Its title is being edited in place (T62 item 13). */
  renaming: boolean;
  onRename: (name: string) => void;
  onCancelRename: () => void;
}) {
  return (
    <div
      {...rowAttributes(row, place)}
      className="tree-row note-row"
      data-event="tree.open"
      aria-label={row.title}
      aria-selected={selected}
      // No tooltip (A1119): the tree shows where the note is, and the time it was last edited
      // covered the rows below.
    >
      <TreeGuides level={row.level} activeGuideDepth={place.activeGuideDepth} />
      {renaming ? (
        <span className="tree-link">
          <RowIcon row={row} />
          {row.noteKey ? (
            <span
              className={row.keyConflict ? 'pm-key-chip pm-key-chip-conflict' : 'pm-key-chip'}
              data-testid="tree-note-key"
            >
              {row.noteKey}
            </span>
          ) : null}
          <NameInput
            label={`Rename ${row.base ? 'base' : row.item ? kindNoun(row.item) : 'note'} ${row.title}`}
            initial={row.untitled ? '' : row.title}
            placeholder="Untitled"
            onCommit={onRename}
            onCancel={onCancelRename}
          />
        </span>
      ) : (
        <a
          className="tree-link"
          href={addressOf(notePath(row.id))}
          tabIndex={-1}
          draggable={false}
          aria-current={open ? 'page' : undefined}
          data-untracked="its row is the control, this link only names it"
          data-untitled={row.untitled ? '' : undefined}
        >
          <RowIcon row={row} />
          {row.noteKey ? (
            <span
              className={row.keyConflict ? 'pm-key-chip pm-key-chip-conflict' : 'pm-key-chip'}
              data-testid="tree-note-key"
              title={row.keyConflict ? `${row.noteKey} — Duplicate key` : row.noteKey}
            >
              {row.noteKey}
            </span>
          ) : null}
          <span className="tree-label">{row.title}</span>
        </a>
      )}
    </div>
  );
}, sameRow);

/** The new folder's row, its name typed in place, at `level`. */
export function NewFolderRow({
  level,
  activeGuideDepth,
  onCommit,
  onCancel,
}: {
  level: number;
  activeGuideDepth?: number | undefined;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="treeitem"
      aria-level={level}
      aria-selected={false}
      className="tree-row draft-row"
      data-untracked="a draft row, its name field is what you use"
      style={depth(level)}
    >
      <TreeGuides level={level} activeGuideDepth={activeGuideDepth} />
      <span className="twisty" data-open={false} aria-hidden="true">
        <ChevronIcon />
      </span>
      <NameInput label="New folder name" initial="" onCommit={onCommit} onCancel={onCancel} />
    </div>
  );
}

/** An open folder with nothing in it says so (#231), where its first row would be. */
export function EmptyFolderRow({
  folderId,
  level,
  activeGuideDepth,
}: {
  folderId: string;
  level: number;
  activeGuideDepth?: number | undefined;
}) {
  return (
    <div
      className="tree-row tree-empty-row"
      style={depth(level)}
      aria-hidden="true"
      data-empty-folder={folderId}
      data-testid="tree-empty-folder"
    >
      <TreeGuides level={level} activeGuideDepth={activeGuideDepth} />
      <span className="tree-label">Empty</span>
    </div>
  );
}

/** A name typed in place: Enter or leaving the field keeps it, Escape cancels. */
function NameInput({
  label,
  initial,
  placeholder = 'Folder name',
  onCommit,
  onCancel,
}: {
  label: string;
  initial: string;
  placeholder?: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const done = useRef(false);
  return (
    <input
      className="tree-input"
      aria-label={label}
      defaultValue={initial}
      placeholder={placeholder}
      autoFocus
      maxLength={200}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          done.current = true;
          onCommit(event.currentTarget.value);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          done.current = true;
          onCancel();
        }
      }}
      onBlur={(event) => {
        if (done.current) return;
        done.current = true;
        onCommit(event.currentTarget.value);
      }}
    />
  );
}

/** A note's, a base's or a plugin kind's icon (PEN-296), or the one set on it (PEN-371). */
function RowIcon({ row }: { readonly row: NoteRow }) {
  const registry = usePluginRegistry();
  return (
    <ItemIcon
      target="note"
      id={row.id}
      size={14}
      className="tree-icon"
      fallback={kindIcon(row.base ? 'base' : row.item, registry)}
    />
  );
}

/** A plugin kind's name for a label, “page”, whatever is turned on. */
function kindNoun(kind: string): string {
  return plugins.registryFor(null).kind(kind)?.name.toLowerCase() ?? 'item';
}
const ChevronIcon = () => <Icon name="chevR" size={12} className="chevron" />;
const PlusIcon = () => <Icon name="plus" size={14} />;
