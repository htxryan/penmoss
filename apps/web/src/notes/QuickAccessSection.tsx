import { MAX_QUICK_ACCESS } from '@penmoss/core/quick-access';
import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { REVEAL, hasTabs, linkAuxHandler, linkHandler, notePath, openPath } from '../router';
import { useStoredCollapse } from '../shell/collapsed';
import { NoteIcon, NoteIconMenuItems } from '../plugins/ItemIcons';
import { ContextMenu } from '../shell/ContextMenu';
import { OpenNoteItems } from '../shell/OpenNoteItems';
import { MenuItem } from '../shell/Menu';
import { useSidebarLayout } from '../shell/sidebar-layout-state';
import { openNoteWindow } from '../window/open';
import { displayTitle } from './list';
import { draggedNoteIds, NOTE_DRAG_TYPE, NOTES_DRAG_TYPE } from './note-drag';
import { useQuickAccess, useQuickAccessNotes } from './quick-access';
import { SectionHead } from '../shell/SectionHead';
import { addressOf } from '../address';

/** Whether Quick Access is collapsed on this device (T51, A946). */
export const QUICK_ACCESS_COLLAPSED_KEY = 'penmoss.sidebar.quickAccess';

const DRAG_TYPE = 'application/x-penmoss-pin';

/**
 * Quick Access at the top of the sidebar (T51, A946): the pinned notes, in pin order, from any
 * source, each a link to the note. A trashed note drops out without being unpinned. Collapsed or
 * open on this device, with the sections' chevron.
 *
 * T53 item 10: a note's right-click menu (or the context-menu key) has Remove from Quick Access;
 * a note dragged onto another goes before or after it, by the half it lands in (Alt+↑ and Alt+↓
 * move the focused one); Settings → Sidebar may name each note's notebook under its title.
 * Shown with no notes too, and a note dragged in from Notebooks or Recent Notes is pinned (A989): before
 * or after the note it lands on, or last.
 */
export function QuickAccessSection({
  activeId,
  tools,
}: {
  readonly activeId: string | null;
  /** The section's drag handle and ✕ (T53 item 8). */
  readonly tools?: ReactNode;
}) {
  const { quickAccessNotebook } = useSidebarLayout();
  const pinned = useQuickAccessNotes(quickAccessNotebook);
  const quickAccess = useQuickAccess();
  const [collapsed, toggle] = useStoredCollapse(QUICK_ACCESS_COLLAPSED_KEY);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [hint, setHint] = useState<{ id: string; after: boolean } | null>(null);
  /** A note from elsewhere is over the section. */
  const [receiving, setReceiving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  /** Moves `pin` to before or after `target`, among every pin (shown or not). */
  const moveNear = (pin: string, target: string, after: boolean) => {
    if (pin === target) return;
    const rest = quickAccess.ids.filter((each) => each !== pin);
    quickAccess.move(pin, rest.indexOf(target) + (after ? 1 : 0));
  };
  const place = (event: DragEvent<HTMLElement>, target: string) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { id: target, after: event.clientY > rect.top + rect.height / 2 };
  };
  /** A pin being moved, or one or more notes from Notebooks or Recent Notes to pin. */
  const accepts = (event: DragEvent<HTMLElement>) =>
    quickAccess.canChange &&
    (dragging !== null ||
      event.dataTransfer.types.includes(NOTE_DRAG_TYPE) ||
      event.dataTransfer.types.includes(NOTES_DRAG_TYPE));
  /** Pins the dropped note(s) in order, before or after `target` (or last); already-pinned ones move there. */
  const pinDropped = (
    event: DragEvent<HTMLElement>,
    target: { id: string; after: boolean } | null,
  ) => {
    const noteIds = draggedNoteIds(event.dataTransfer);
    if (noteIds.length === 0) return;
    const current = [...quickAccess.ids];
    let full = false;
    const pinnedNow: string[] = [];
    for (const note of noteIds) {
      if (current.includes(note)) {
        pinnedNow.push(note);
      } else if (quickAccess.toggle(note)) {
        current.push(note);
        pinnedNow.push(note);
      } else {
        full = true;
      }
    }
    if (full) {
      setNotice(
        `Quick Access is full: it holds ${MAX_QUICK_ACCESS} notes. Unpin one to pin ${noteIds.length > 1 ? 'all of these notes' : 'this note'}.`,
      );
    } else {
      setNotice(null);
    }
    if (pinnedNow.length === 0) return;
    if (target) {
      const ordered = target.after ? [...pinnedNow].reverse() : pinnedNow;
      for (const note of ordered) {
        if (note === target.id) continue;
        const without = current.filter((each) => each !== note);
        const at = without.indexOf(target.id);
        if (at < 0) continue;
        const dest = at + (target.after ? 1 : 0);
        quickAccess.move(note, dest);
        without.splice(dest, 0, note);
        current.length = 0;
        current.push(...without);
      }
    } else {
      for (const note of pinnedNow) {
        const without = current.filter((each) => each !== note);
        quickAccess.move(note, without.length);
        without.push(note);
        current.length = 0;
        current.push(...without);
      }
    }
  };
  const endDrop = () => {
    setHint(null);
    setDragging(null);
    setReceiving(false);
  };
  const focusPin = (pin: string) =>
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLElement>(`[data-note-id="${pin}"]`)?.focus(),
    );
  const closeMenu = () => {
    const pin = menu?.id;
    setMenu(null);
    if (pin) focusPin(pin);
  };

  return (
    <section
      className="sb-section sb-quick"
      aria-labelledby={`${id}-name`}
      data-testid="quick-access"
      data-collapsed={collapsed ? 'true' : undefined}
      data-receiving={receiving ? 'true' : undefined}
      onDragOver={(event) => {
        if (dragging || !accepts(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        if (!receiving) setReceiving(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setReceiving(false);
          setHint(null);
        }
      }}
      onDrop={(event) => {
        if (dragging || !accepts(event)) return;
        event.preventDefault();
        pinDropped(event, null);
        endDrop();
      }}
    >
      <SectionHead
        name="Quick Access"
        data-event="sidebar.quick-access.toggle"
        nameId={`${id}-name`}
        collapsed={collapsed}
        onToggle={toggle}
        controls={`${id}-body`}
        tools={tools}
        hint={
          // On the title's row, so an empty Quick Access costs the sidebar no more than its title.
          pinned.length === 0 ? (
            <span className="sb-section-hint" data-testid="quick-access-empty">
              Drag Here to Pin
            </span>
          ) : undefined
        }
      />
      {collapsed ? null : pinned.length === 0 ? (
        // Open and empty: quiet words in the panel, not a bare gap (feedback of 6 Nov).
        <p id={`${id}-body`} className="sb-quick-empty" data-testid="quick-access-none">
          No notes
        </p>
      ) : (
        <ul ref={list} id={`${id}-body`} className="sb-quick-list" role="list">
          {pinned.map((note, index) => (
            <li
              key={note.id}
              data-dragging={dragging === note.id ? '' : undefined}
              data-drop={
                hint?.id === note.id && dragging !== note.id
                  ? hint.after
                    ? 'after'
                    : 'before'
                  : undefined
              }
              onDragOver={(event) => {
                if (!accepts(event)) return;
                event.preventDefault();
                event.stopPropagation();
                event.dataTransfer.dropEffect = dragging ? 'move' : 'copy';
                if (!dragging && !receiving) setReceiving(true);
                const next = place(event, note.id);
                if (hint?.id !== next.id || hint.after !== next.after) setHint(next);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setHint(null);
              }}
              onDrop={(event) => {
                if (!accepts(event)) return;
                event.preventDefault();
                event.stopPropagation();
                if (dragging) moveNear(dragging, note.id, place(event, note.id).after);
                else pinDropped(event, place(event, note.id));
                endDrop();
              }}
            >
              <a
                className="sb-item"
                data-ui="item"
                data-event="sidebar.quick-access.note"
                href={addressOf(notePath(note.id))}
                draggable={quickAccess.canChange}
                aria-current={note.id === activeId ? 'page' : undefined}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                data-testid="quick-access-note"
                data-note-id={note.id}
                onClick={linkHandler(notePath(note.id), REVEAL)}
                onAuxClick={linkAuxHandler(notePath(note.id), REVEAL)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setMenu({ x: event.clientX, y: event.clientY, id: note.id });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    setMenu({ x: rect.left + 16, y: rect.bottom, id: note.id });
                    return;
                  }
                  if (!event.altKey || !quickAccess.canChange) return;
                  const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
                  const target = pinned[index + by];
                  if (by === 0 || !target) return;
                  event.preventDefault();
                  moveNear(note.id, target.id, by > 0);
                  focusPin(note.id);
                }}
                onDragStart={(event) => {
                  event.dataTransfer.setData(DRAG_TYPE, note.id);
                  event.dataTransfer.effectAllowed = 'move';
                  setDragging(note.id);
                }}
                onDragEnd={endDrop}
              >
                <NoteIcon noteId={note.id} size={16} fallback="file" />
                <span className="label">
                  <span className="sb-item-title">{displayTitle(note.title)}</span>
                  {note.notebook !== null ? (
                    <span className="sb-item-notebook" data-testid="quick-access-notebook-name">
                      {note.notebook}
                    </span>
                  ) : null}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {notice ? (
        <p className="list-empty" role="status" data-testid="quick-access-notice">
          {notice}
        </p>
      ) : null}
      {menu ? (
        <ContextMenu
          label={`Quick Access: “${displayTitle(pinned.find((note) => note.id === menu.id)?.title ?? '')}”`}
          x={menu.x}
          y={menu.y}
          onClose={closeMenu}
        >
          {/* The open group leads, as on the tree's notes (Ryan, A1571). */}
          <OpenNoteItems
            testIdPrefix="quick-access"
            onTab={
              hasTabs()
                ? () => {
                    const pin = menu.id;
                    setMenu(null);
                    openPath(notePath(pin), 'background', REVEAL);
                  }
                : null
            }
            onWindow={() => {
              const pin = menu.id;
              setMenu(null);
              openNoteWindow(pin);
            }}
          />
          <MenuItem
            icon="pin"
            data-testid="quick-access-remove"
            data-event="sidebar.quick-access.remove"
            disabled={!quickAccess.canChange}
            onClick={() => {
              const pin = menu.id;
              setMenu(null);
              quickAccess.toggle(pin);
            }}
          >
            Remove from Quick Access
          </MenuItem>
          <NoteIconMenuItems noteId={menu.id} testIdPrefix="quick-access" onDone={closeMenu} />
        </ContextMenu>
      ) : null}
    </section>
  );
}
