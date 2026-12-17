/**
 * A base's views as tabs (PEN-269, B4): each with its layout's icon and its name, the shown one
 * with its menu (View Settings…, Rename View, Duplicate View, Delete View…), and Add View, which
 * asks for a name (unique in the base) and a layout.
 */
import {
  type BaseDefinition,
  type BaseView,
  duplicateView,
  isShownLayout,
  layoutIcon,
  LAYOUTS,
  newView,
  uniqueViewName,
  viewNameProblem,
} from '@penmoss/core/bases';
import type { PropertySchema } from '@penmoss/core/properties';
import { removeView, setView } from '@penmoss/model/base';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { Menu, MenuItem } from '../shell/Menu';
import { Segmented } from '../shell/Segmented';
import { showToast } from '../toasts/toasts';
import { useWindowMenu } from './model';
import { BasePopover } from './Popover';
import { usePluginRegistry } from '../plugins/use-plugins';

export function ViewTabs({
  doc,
  base,
  active,
  schema,
  onPick,
  onSettings,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly active: BaseView;
  /** The notebook's property types: a new Board's lanes start from a Select. */
  readonly schema: PropertySchema;
  readonly onPick: (id: string) => void;
  /** Opens View Settings… for the shown view. */
  readonly onSettings: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Plugins' layouts by type (PEN-376): a Map's tab shows its plugin's icon.
  const plugged = usePluginRegistry().baseViews();
  const [deleting, setDeleting] = useState<BaseView | null>(null);
  // A view's tab dragged along the strip (PEN-311 item 12), and where it would go.
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{
    readonly id: string;
    readonly side: 'before' | 'after';
  } | null>(null);
  /** Puts `id` before the view `before` (null: last), and keeps it shown. */
  const place = (id: string, before: string | null) => {
    const moved = base.views.find((each) => each.id === id);
    if (!moved || before === id) return;
    setView(doc, moved, null, before);
  };
  /** Moves the view one place along: Move Left and Move Right, where a drag is awkward. */
  const shift = (index: number, step: -1 | 1) => {
    const view = base.views[index]!;
    const others = base.views.filter((each) => each.id !== view.id);
    const at = index + step;
    if (at < 0 || at > others.length) return;
    place(view.id, others[at]?.id ?? null);
  };
  const addButton = useRef<HTMLButtonElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  // The strip scrolls sideways, so the shown view's menu is placed in the window.
  const menu = useWindowMenu();
  // The shown view's tab stays in sight in the strip, however many views and however narrow.
  useEffect(() => {
    const show = () =>
      tabs.current
        ?.querySelector<HTMLElement>(`[data-view="${CSS.escape(active.id)}"]`)
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    show();
    const strip = tabs.current;
    if (!strip || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(show);
    watch.observe(strip);
    return () => watch.disconnect();
  }, [active.id]);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const count = base.views.length;
    const next =
      event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (index + step + count) % count;
    const view = base.views[next]!;
    onPick(view.id);
    requestAnimationFrame(() =>
      tabs.current?.querySelector<HTMLElement>(`[data-view="${CSS.escape(view.id)}"]`)?.focus(),
    );
  };

  return (
    <div className="bx-viewbar">
      <div className="bx-views" role="tablist" aria-label="Views" ref={tabs}>
        {base.views.map((view, index) => {
          const selected = view.id === active.id;
          if (renaming === view.id) {
            return (
              <RenameField
                key={view.id}
                base={base}
                view={view}
                onDone={(name) => {
                  setRenaming(null);
                  if (name !== null && name !== view.name) setView(doc, { ...view, name });
                }}
              />
            );
          }
          return (
            <span
              key={view.id}
              className="bx-viewtab"
              data-selected={selected ? 'true' : undefined}
              data-dragging={dragging === view.id ? 'true' : undefined}
              data-drop={dropAt?.id === view.id ? dropAt.side : undefined}
              data-testid="base-view-drag"
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', view.name);
                setDragging(view.id);
              }}
              onDragOver={(event) => {
                if (!dragging || dragging === view.id) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                const box = event.currentTarget.getBoundingClientRect();
                const side = event.clientX < box.left + box.width / 2 ? 'before' : 'after';
                if (dropAt?.id !== view.id || dropAt.side !== side)
                  setDropAt({ id: view.id, side });
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setDropAt(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragging && dropAt) {
                  const after = base.views.filter((each) => each.id !== dragging);
                  const at = after.findIndex((each) => each.id === dropAt.id);
                  const before = dropAt.side === 'before' ? dropAt.id : (after[at + 1]?.id ?? null);
                  place(dragging, before);
                }
                setDragging(null);
                setDropAt(null);
              }}
              onDragEnd={() => {
                setDragging(null);
                setDropAt(null);
              }}
            >
              <button
                data-ui="option"
                type="button"
                role="tab"
                className="bx-view"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                data-view={view.id}
                data-event="base.view.pick"
                data-testid="base-view-tab"
                onClick={() => onPick(view.id)}
                onDoubleClick={() => setRenaming(view.id)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
              >
                <Icon name={plugged.get(view.type)?.view.icon ?? layoutIcon(view.type)} size={14} />
                <span data-user-text="">{view.name}</span>
                {isShownLayout(view.type) || plugged.get(view.type)?.on ? null : (
                  <span className="t-meta">Not Shown</span>
                )}
              </button>
              {selected ? (
                <div ref={menu.anchor} className="bx-winmenu" style={menu.style}>
                  <Menu
                    label={`${view.name} Actions`}
                    icon="chevD"
                    iconSize={12}
                    className="icon-btn bx-view-more"
                    onOpenChange={menu.onOpenChange}
                    data-event="base.view.menu"
                    testId="base-view-menu"
                  >
                    <MenuItem icon="gear" data-event="base.view.settings" onClick={onSettings}>
                      View Settings…
                    </MenuItem>
                    <div className="menu-sep" role="separator" />
                    <MenuItem
                      icon="pencil"
                      data-event="base.view.rename"
                      onClick={() => setRenaming(view.id)}
                    >
                      Rename View
                    </MenuItem>
                    <MenuItem
                      icon="copy"
                      data-event="base.view.duplicate"
                      onClick={() => {
                        const copy = duplicateView(base, view);
                        const next = base.views[index + 1];
                        setView(doc, copy, null, next ? next.id : null);
                        onPick(copy.id);
                      }}
                    >
                      Duplicate View
                    </MenuItem>
                    {/* Drag a tab along the strip, or these where dragging is awkward (PEN-311). */}
                    <MenuItem
                      icon="arrowL"
                      data-event="base.view.move-left"
                      disabled={index === 0}
                      onClick={() => shift(index, -1)}
                    >
                      Move Left
                    </MenuItem>
                    <MenuItem
                      icon="arrowR"
                      data-event="base.view.move-right"
                      disabled={index === base.views.length - 1}
                      onClick={() => shift(index, 1)}
                    >
                      Move Right
                    </MenuItem>
                    <div className="menu-sep" role="separator" />
                    <MenuItem
                      icon="trash"
                      danger
                      data-event="base.view.delete"
                      disabled={base.views.length < 2}
                      onClick={() => setDeleting(view)}
                    >
                      Delete View…
                    </MenuItem>
                  </Menu>
                </div>
              ) : null}
            </span>
          );
        })}
      </div>
      <div className="bx-anchor">
        <button
          data-ui="submit"
          ref={addButton}
          type="button"
          className="bx-view bx-addview"
          aria-label="Add View"
          data-tip="Add View"
          aria-haspopup="dialog"
          aria-expanded={adding}
          data-event="base.view.add"
          data-testid="base-add-view"
          onClick={() => setAdding(!adding)}
        >
          <Icon name="plus" size={14} />
        </button>
        {adding ? (
          <NewViewPopover
            base={base}
            opener={addButton}
            onClose={() => setAdding(false)}
            onAdd={(name, type) => {
              const view = newView(base, name, type, schema);
              setView(doc, view);
              setAdding(false);
              onPick(view.id);
            }}
          />
        ) : null}
      </div>
      {deleting ? (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          dialog="baseDeleteView"
          testId="base-delete-view"
          onCancel={() => setDeleting(null)}
          onSubmit={() => {
            const gone = deleting;
            setDeleting(null);
            const others = base.views.filter((view) => view.id !== gone.id);
            if (gone.id === active.id && others[0]) onPick(others[0].id);
            removeView(doc, gone.id);
            showToast({ text: `Deleted the view “${gone.name}”`, tone: 'done' });
          }}
        >
          <p>
            Its filter, columns, sort and settings go. The notes stay as they are, and the base’s
            other views keep theirs.
          </p>
          <div className="confirm-actions">
            <button
              data-ui="dismiss"
              type="button"
              className="btn"
              data-event="base.view.delete-cancel"
              onClick={() => setDeleting(null)}
            >
              Cancel
            </button>
            <button
              data-ui="submit"
              type="submit"
              className="btn danger-fill"
              data-event="base.view.delete-confirm"
            >
              Delete View
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** Rename View: the tab becomes a field; Enter or leaving it saves a unique name. */
function RenameField({
  base,
  view,
  onDone,
}: {
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly onDone: (name: string | null) => void;
}) {
  const [name, setName] = useState(view.name);
  const done = useRef(false);
  const problem = viewNameProblem(base.views, name, view.id);
  const finish = (save: boolean) => {
    if (done.current) return;
    if (save && problem) {
      showToast({ text: problem, tone: 'error', testId: 'base-view-name-problem' });
      if (name.trim() === '') {
        done.current = true;
        onDone(null);
      }
      return;
    }
    done.current = true;
    onDone(save ? name.trim() : null);
  };
  return (
    <span
      className="bx-view bx-renaming"
      aria-selected="true"
      role="tab"
      data-untracked="holds the name field"
    >
      <input
        className="input bx-rename"
        aria-label="View Name"
        aria-invalid={problem ? true : undefined}
        data-event="base.view.rename-field"
        autoFocus
        maxLength={80}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          if (problem) {
            done.current = true;
            onDone(null);
          } else finish(true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            finish(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            finish(false);
          }
        }}
      />
    </span>
  );
}

/** New View: a name, unique in the base, and a layout. */
function NewViewPopover({
  base,
  opener,
  onClose,
  onAdd,
}: {
  readonly base: BaseDefinition;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onAdd: (name: string, type: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [type, setType] = useState<string>('table');
  // Penmoss's layouts, then each that a plugin that's on adds (PEN-376): Map, ….
  const registry = usePluginRegistry();
  const layouts = [
    ...LAYOUTS.map((layout) => ({ value: layout.type, label: layout.label, icon: layout.icon })),
    ...[...registry.baseViews().values()]
      .filter((each) => each.on)
      .map((each) => ({ value: each.view.type, label: each.view.name, icon: each.view.icon })),
  ];
  const problem = name.trim() === '' ? null : viewNameProblem(base.views, name);
  const bad = name.trim() === '' || problem !== null;
  const add = () => {
    if (!bad) onAdd(name.trim(), type);
  };
  return (
    <BasePopover
      label="New View"
      dialog="baseNewView"
      opener={opener}
      className="bx-newview"
      testId="base-new-view"
      onClose={onClose}
    >
      <label className="bx-nvfield">
        <span className="t-list-head">Name</span>
        <input
          className="input"
          aria-label="View Name"
          aria-invalid={problem ? true : undefined}
          placeholder={`Such as ${uniqueViewName(base.views, 'Finished This Year')}`}
          data-event="base.view.new-name"
          data-typed="baseNewView"
          data-typed-field="name"
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
      </label>
      <span className="t-list-head bx-nvlabel" id={`${id}-layout`}>
        Layout
      </span>
      <Segmented<string>
        name={`${id}-type`}
        labelledBy={`${id}-layout`}
        value={type}
        event="base.view.new-layout"
        options={layouts}
        onChange={setType}
      />
      <p className={problem ? 't-help bx-err' : 't-help'} role="status">
        {problem ??
          (name.trim() === ''
            ? 'Name the view, such as “Finished This Year”.'
            : 'It starts with every note in the base and the first view’s columns.')}
      </p>
      <div className="bx-equal">
        <button
          data-ui="dismiss"
          type="button"
          className="btn"
          data-event="base.view.new-cancel"
          onClick={onClose}
        >
          Cancel
        </button>
        <button
          data-ui="submit"
          type="button"
          className="btn primary"
          data-event="base.view.new-confirm"
          disabled={bad}
          onClick={add}
        >
          Add View
        </button>
      </div>
    </BasePopover>
  );
}
