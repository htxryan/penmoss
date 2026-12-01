import { SIDEBAR_SECTION_NAMES, type SidebarSection } from '@penmoss/core/sidebar-layout';
import { Icon } from '@penmoss/ui/icons';
import { useRef, type ReactNode } from 'react';
import { useScrollArea } from '../analytics/scroll';
import { useReorder, type Reorder } from './reorder';
import { useOnRevealNotebooks } from './reveal-notebooks';
import type { SidebarLayout } from './sidebar-layout-state';

/**
 * Sections kept mounted, hidden, while turned off: Notebooks' tree registers New Folder, New
 * Notebook and the sort commands, which work from the palette and their keys regardless.
 */
const KEPT_MOUNTED: ReadonlySet<SidebarSection> = new Set(['notebooks']);

/**
 * The shown sections, in order (T53 item 8): each in its own part of the list, the lines between
 * them running edge to edge. A section's title row carries its tools (`render`'s argument): a
 * drag handle and ✕. A section dropped on another goes before or after it, by the half it lands
 * in. A part with nothing in it takes no room.
 */
export function SidebarSections({
  layout,
  render,
  leads,
}: {
  readonly layout: SidebarLayout;
  readonly render: Readonly<Record<SidebarSection, (tools: ReactNode) => ReactNode>>;
  /** A section's own button, first among its tools (the Tags page's, PEN-68). */
  readonly leads?: Partial<Readonly<Record<SidebarSection, ReactNode>>>;
}) {
  // Recent Notes and Tags scroll on their own (PEN-175): `scroll sidebar.recent`, `sidebar.tags`.
  const recent = useRef<HTMLDivElement>(null);
  const tags = useRef<HTMLDivElement>(null);
  useScrollArea('sidebar.recent', recent, null);
  useScrollArea('sidebar.tags', tags, null);
  useOnRevealNotebooks(() => {
    if (layout.hidden.has('notebooks') && layout.canChange) layout.setHidden('notebooks', false);
  });
  const reorder = useReorder({
    ids: layout.order,
    type: 'application/x-penmoss-section',
    disabled: !layout.canChange,
    onMove: (id, index) => layout.move(id, index),
    // Sections hold lists that take Alt+↑ and Alt+↓ themselves (Quick Access).
    rowKeys: false,
    // Past the next section that shows, whatever hidden or empty ones lie between, so every
    // press visibly moves it.
    stepPast: (id, by) => {
      const showing = layout.shown.filter(
        (each) =>
          each === id ||
          (document.querySelector(`.sb-part[data-section="${each}"]`)?.childElementCount ?? 0) > 0,
      );
      return showing[showing.indexOf(id) + by];
    },
  });
  return layout.order
    .filter((id) => layout.shown.includes(id) || KEPT_MOUNTED.has(id))
    .map((id) => (
      <div
        key={id}
        hidden={!layout.shown.includes(id)}
        ref={id === 'recent' ? recent : id === 'tags' ? tags : undefined}
        className="sb-part"
        data-section={id}
        data-testid={`sidebar-section-${id}`}
        {...reorder.rowProps(id)}
      >
        {render[id](<SectionTools id={id} layout={layout} lead={leads?.[id]} reorder={reorder} />)}
      </div>
    ));
}

/**
 * A section's tools on its title row (T53 item 8), shown while the pointer is over the row or
 * focus is in it: a handle to drag it to a new place (or ↑ and ↓ on it, from the keyboard) and
 * ✕ to hide it (Settings → Sidebar shows it again, T62 item 11).
 */
function SectionTools({
  id,
  layout,
  lead,
  reorder,
}: {
  readonly id: SidebarSection;
  readonly layout: SidebarLayout;
  /** The section's own button, before the handle. */
  readonly lead?: ReactNode;
  readonly reorder: Reorder<SidebarSection>;
}) {
  const name = SIDEBAR_SECTION_NAMES[id];
  if (!layout.canChange) {
    return lead ? (
      <span className="sb-part-tools row-end" data-testid="section-tools">
        {lead}
      </span>
    ) : null;
  }
  return (
    <span className="sb-part-tools row-end" data-testid="section-tools">
      {lead}
      <button
        type="button"
        className="icon-btn sb-part-grip"
        data-ui="item"
        data-event="sidebar.section.move"
        aria-label={`Move ${name}`}
        aria-description="Drag, or press the up or down arrow"
        data-tip={`Drag to Move ${name}`}
        data-testid="section-move"
        {...reorder.handleProps(id)}
      >
        <Icon name="grip" size={14} />
      </button>
      <button
        type="button"
        className="icon-btn"
        data-ui="item"
        data-event="sidebar.section.hide"
        aria-label={`Hide ${name}`}
        data-tip={`Hide ${name}`}
        data-testid="section-hide"
        onClick={() => layout.setHidden(id, true)}
      >
        <Icon name="close" size={14} />
      </button>
    </span>
  );
}
