import { Icon } from '@penmoss/ui/icons';
import { useEffect, useId, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { gitNotebookPath, linkHandler, navigate, useLocation } from '../router';
import { ContextMenu } from '../shell/ContextMenu';
import { MenuItem } from '../shell/Menu';
import { devicePref, useDevicePref } from '../shell/device-pref';
import { getDragSession } from '../workspace/drag-session';
import { FolderTree } from '../workspace/FolderTree';
import { TreeActions } from '../workspace/TreeActions';
import type { GitSyncStatus } from './engine-host';
import { NotebookBadge } from './NotebookBadge';
import type { GitSource } from './git-source';
import { useShownGitStatus } from './hooks';
import { NameClash } from './NameClash';
import { useNotebookRename } from './notebook-names';
import type { Source } from './registry';
import './sources.css';
import { addressOf } from '../address';

/** Which sections are collapsed on this device (A862). */
const COLLAPSED_SECTIONS_KEY = 'penmoss.sidebar.sections.collapsed';

const collapsedSections = devicePref(COLLAPSED_SECTIONS_KEY, {
  parse: (stored): ReadonlySet<string> => {
    try {
      const parsed: unknown = JSON.parse(stored ?? '[]');
      return new Set(Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  },
  serialise: (ids) => JSON.stringify([...ids]),
});

const LABELS: Record<GitSyncStatus['phase'], string> = {
  starting: 'Starting',
  syncing: 'Syncing',
  synced: 'Synced',
  offline: 'Offline',
  stopped: 'Sync Stopped',
};

/**
 * A git notebook's sync status, as the status bar reads it, for both its row's red band and its
 * dot (R2-5). The one place they read it: as shown (R2-7), so a stopped sync stays Sync Stopped
 * through its retries (sources/hooks.ts).
 */
function useGitStatus(source: GitSource): GitSyncStatus {
  return useShownGitStatus(source);
}

/**
 * A git notebook's sync state on its section's header (T50; a dot since T51, A933): the words
 * and the detail are its tooltip and accessible name. Clicking the dot triggers an eager sync
 * (Feedback 14 Dec 2026); when sync is stopped it stays a link to the notebook's Settings page
 * so the user can see the error and recover (R2-5, A1098).
 */
function GitSectionStatus({ source, status }: { source: GitSource; status: GitSyncStatus }) {
  const waiting = status.pending.filter((id) => id !== 'workspace').length;
  // Quitting waits for this push (#170 F8).
  const label = status.closing
    ? 'Pushing…'
    : `${LABELS[status.phase]}${waiting > 0 ? ` · ${waiting} waiting` : ''}`;
  const tip = status.detail ? `${label}. ${status.detail}` : label;
  if (status.phase === 'stopped') {
    return (
      <a
        data-event="sidebar.notebook.sync-status"
        className="sync-dot"
        data-ui="item"
        href={addressOf(gitNotebookPath(source.id))}
        data-testid="section-sync"
        data-state={status.phase}
        data-pending={waiting}
        data-label={label}
        aria-label={`Sync status: ${tip}`}
        data-tip={tip}
        onClick={linkHandler(gitNotebookPath(source.id))}
      >
        <Icon name="warning" size={12} />
      </a>
    );
  }
  return (
    <button
      type="button"
      data-event="sidebar.notebook.sync-status"
      className="sync-dot"
      data-ui="item"
      data-testid="section-sync"
      data-state={status.phase}
      data-pending={waiting}
      data-label={label}
      aria-label={`Sync status: ${tip}`}
      data-tip={tip}
      onClick={() => source.syncNow()}
    >
      <span className="dot" aria-hidden="true" />
    </button>
  );
}

/**
 * One source's part of the sidebar (T50 G3, A862; the T43 P3 section): its name, its sync
 * state (a dot, T51 A933), its folder tree and its own Trash (on its name's row, T53).
 * Collapsed or open on this device. Rendered inside
 * the source's `SourceScope`, so the tree and everything it opens are the source's own.
 */
export function SourceSection({
  source,
  activeId,
  currentFolder,
  onCurrentFolderChange,
  active,
  onActivate,
  shown,
  headOnly = false,
}: {
  source: Source;
  activeId: string | null;
  currentFolder: string | null;
  onCurrentFolderChange: (folderId: string | null) => void;
  /** This section's tree answers the tree commands (the one in use). */
  active: boolean;
  /**
   * Makes this section the one in use, before a click in it lands (A862): its buttons run the
   * tree commands, which the section in use answers.
   */
  onActivate?: () => void;
  shown: boolean;
  /** Its name's row alone, without its tree (the badge's preview in Settings, A1564). */
  headOnly?: boolean;
}) {
  const [collapsedIds, setCollapsedIds] = useDevicePref(collapsedSections);
  const collapsed = collapsedIds.has(source.id);
  const id = useId();
  const trash = `/trash?source=${encodeURIComponent(source.id)}`;
  const location = useLocation();
  const trashOpen =
    location.pathname === '/trash' &&
    new URLSearchParams(location.search).get('source') === source.id;
  // Its row's menu (Ryan's review of PR #192): Rename Notebook, in place, and its settings.
  const head = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const springExpand = useRef<number | null>(null);
  const clearSpringExpand = () => {
    if (springExpand.current !== null) {
      window.clearTimeout(springExpand.current);
      springExpand.current = null;
    }
  };
  useEffect(() => clearSpringExpand, []);
  const onHeadDragOver = (event: DragEvent<HTMLElement>) => {
    if (!collapsed) return;
    const session = getDragSession();
    if (!session || session.sourceId === source.id) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (springExpand.current === null) {
      springExpand.current = window.setTimeout(() => {
        springExpand.current = null;
        const next = new Set(collapsedSections.read());
        next.delete(source.id);
        setCollapsedIds(next);
      }, 500);
    }
  };
  const onHeadDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clearSpringExpand();
  };
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [newTopFolderToken, setNewTopFolderToken] = useState(0);
  const { rename, clash, message, cancel } = useNotebookRename(source);
  const startNewTopFolder = () => {
    onCurrentFolderChange(null);
    if (collapsed) {
      const next = new Set(collapsedSections.read());
      next.delete(source.id);
      setCollapsedIds(next);
    }
    setNewTopFolderToken((count) => count + 1);
  };
  const status = useGitStatus(source);
  const openMenu = (event: MouseEvent) => {
    if (renaming) return;
    event.preventDefault();
    // From the keyboard (the context-menu key, Shift+F10) there is no pointer: under the row.
    const rect = head.current?.getBoundingClientRect();
    const fromKeys = event.clientX === 0 && event.clientY === 0;
    setMenu({
      x: fromKeys && rect ? rect.left + 16 : event.clientX,
      y: fromKeys && rect ? rect.bottom : event.clientY,
    });
  };
  const closeMenu = () => {
    setMenu(null);
    toggle.current?.focus();
  };
  const finish = (name: string | null) => {
    setRenaming(false);
    if (name !== null) void rename(name);
    requestAnimationFrame(() => toggle.current?.focus());
  };
  return (
    <section
      className="sb-section sb-source"
      aria-labelledby={`${id}-name`}
      data-testid="source-section"
      data-source={source.id}
      data-kind={source.kind}
      data-collapsed={collapsed ? 'true' : undefined}
      onPointerDownCapture={onActivate}
      onFocusCapture={onActivate}
    >
      {/* A red band while its sync is stopped, as the status bar's Sync Stopped (R2-5). */}
      <header
        ref={head}
        className="sb-section-head"
        data-sync={status.phase}
        onContextMenu={openMenu}
        onDragOver={onHeadDragOver}
        onDragLeave={onHeadDragLeave}
        onDrop={clearSpringExpand}
      >
        {renaming ? (
          <div className="sb-section-rename">
            <Icon name={collapsed ? 'chevR' : 'chevD'} size={12} />
            <NotebookBadge source={source} size={18} decorative className="sb-source-badge" />
            <NotebookNameInput
              label={`Rename Notebook ${source.name}`}
              initial={source.name}
              onDone={finish}
            />
          </div>
        ) : (
          <button
            data-event={collapsed ? 'sidebar.notebook.expand' : 'sidebar.notebook.collapse'}
            ref={toggle}
            type="button"
            className="sb-section-toggle sb-notebook-name"
            data-ui="item"
            aria-expanded={!collapsed}
            aria-controls={`${id}-body`}
            onClick={() => {
              const next = new Set(collapsedSections.read());
              if (collapsed) next.delete(source.id);
              else next.add(source.id);
              setCollapsedIds(next);
            }}
          >
            <Icon name={collapsed ? 'chevR' : 'chevD'} size={12} />
            {/* Its badge before its name (PEN-140); the name beside it says the same aloud. */}
            <NotebookBadge source={source} size={18} decorative className="sb-source-badge" />
            <span id={`${id}-name`} className="sb-section-name">
              {source.name}
            </span>
          </button>
        )}
        {/* Its actions on the name's row, on hover (T53 item 4), even while it is collapsed. */}
        <TreeActions
          currentFolder={currentFolder}
          onCurrentFolderChange={onCurrentFolderChange}
          trash={{ href: trash, testId: 'section-trash', current: trashOpen }}
          // Its ⋯ menu renames too, as its right-click does (R2-21).
          onRename={renaming ? undefined : () => setRenaming(true)}
          onNewFolder={startNewTopFolder}
        />
        <GitSectionStatus source={source} status={status} />
      </header>
      {menu ? (
        <ContextMenu label={`Notebook ${source.name}`} x={menu.x} y={menu.y} onClose={closeMenu}>
          <MenuItem
            data-event="sidebar.notebook.rename"
            icon="pencil"
            data-testid="notebook-rename"
            onClick={() => {
              setMenu(null);
              setRenaming(true);
            }}
          >
            Rename Notebook
          </MenuItem>
          <MenuItem
            data-event="sidebar.notebook.settings"
            icon="settings"
            data-testid="notebook-settings"
            onClick={() => {
              setMenu(null);
              navigate(gitNotebookPath(source.id));
            }}
          >
            Notebook Settings
          </MenuItem>
        </ContextMenu>
      ) : null}
      {renaming ? (
        <p className="sb-section-clash muted" data-testid="notebook-rename-hint">
          Renames it on every device that syncs it.
        </p>
      ) : clash ? (
        <div className="sb-section-clash">
          <NameClash
            name={clash.name}
            other={clash.other}
            suggestion={clash.suggestion}
            onUse={(name) => void rename(name)}
            onKeep={() => void rename(clash.name, true)}
            onCancel={cancel}
          />
        </div>
      ) : message && !message.startsWith('Renamed') ? (
        <p className="sb-section-clash muted" role="status">
          {message}
        </p>
      ) : null}
      {collapsed || headOnly ? null : (
        <div id={`${id}-body`} className="sb-section-body">
          <FolderTree
            activeId={activeId}
            currentFolder={currentFolder}
            onCurrentFolderChange={onCurrentFolderChange}
            shown={shown}
            active={active}
            newTopFolderToken={newTopFolderToken}
          />
        </div>
      )}
    </section>
  );
}

/**
 * The notebook's name, edited in place on its row (Rename Notebook): Enter or leaving it renames,
 * Escape keeps the name. As a folder's Rename in the tree (FolderTree's NameInput).
 */
function NotebookNameInput({
  label,
  initial,
  onDone,
}: {
  label: string;
  initial: string;
  /** The name typed, or null for Escape. */
  onDone: (name: string | null) => void;
}) {
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      className="tree-input"
      aria-label={label}
      data-testid="notebook-rename-input"
      defaultValue={initial}
      autoFocus
      maxLength={80}
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(event.currentTarget.value);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          finish(null);
        }
      }}
      onBlur={(event) => finish(event.currentTarget.value)}
    />
  );
}
