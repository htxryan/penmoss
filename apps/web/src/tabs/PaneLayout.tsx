/**
 * The main window's panes (PEN-368): each with its tab strip and its page, placed from the split
 * tree as siblings, so a split or a closed pane never remounts another pane's editor; the
 * dividers between them; and, while a tab is dragged over a pane, where it would go.
 *
 * A pane's strip, tab menu and page reach its own group (`TabsContext`), and its page reaches
 * the commands through the pane's scope (pane-scope.ts), which answers only while the pane is
 * focused. A press or focus anywhere in a pane focuses it, before the click acts.
 */
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useEveryOpenNoteList } from '../sources/lists';
import { CommandsContext, useCommands } from '../commands/hooks';
import { paneScope } from '../commands/pane-scope';
import { record } from '../analytics/record';
import { parseRoute } from '../router';
import { ShellPage, type ShellRoute } from '../shell/ShellPage';
import type { GroupTabs } from './controller';
import { pageTitle } from './describe';
import { TabStripEnd, TabsContext, useLayoutState, useWindowTabs } from './hooks';
import { isStacked, paneRects, type DividerRect, type PaneRect } from './layout';
import { TAB_DRAG_TYPE } from './look';
import { PageTab } from './page';
import { activeTab, type Tab } from './state';
import { TabStrip } from './TabStrip';

/** Where a tab dragged over a pane would go: into it, or a new pane on one of its sides. */
type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

/** When Tab or Shift-Tab was last pressed: focus that follows it soon came by the keyboard. */
let tabbedAt = -Infinity;
const KEY_FOCUS_MS = 400;
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Tab' || event.key === 'F6') tabbedAt = performance.now();
    },
    true,
  );
}

/** Each drop zone's tracked id (PEN-137). */
const DROP_EVENTS: Readonly<Record<DropZone, string>> = {
  center: 'panes.drop.center',
  left: 'panes.drop.left',
  right: 'panes.drop.right',
  top: 'panes.drop.top',
  bottom: 'panes.drop.bottom',
};

/** How far into a pane, as a share of its size, an edge's drop zone reaches. */
const EDGE = 0.25;

/** A pane's page path: under Settings (full-window, A1497), the page Settings goes back to. */
function pagePath(tab: Tab): string {
  for (let index = tab.index; index >= 0; index--) {
    const path = tab.entries[index]?.path;
    if (path !== undefined && !isSettingsPath(path)) return path;
  }
  return '/';
}

const isSettingsPath = (path: string): boolean => {
  const route = parseRoute(path.split('?')[0] ?? '');
  return route.name === 'settings';
};

/** A path as the shell's route and its query. */
function routeOf(path: string): { readonly route: ShellRoute; readonly params: URLSearchParams } {
  const at = path.indexOf('?');
  const pathname = at < 0 ? path : path.slice(0, at);
  const route = parseRoute(pathname);
  const params = new URLSearchParams(at < 0 ? '' : path.slice(at + 1));
  if (route.name === 'settings' || route.name === 'window') {
    return { route: { name: 'home' }, params };
  }
  return { route, params };
}

const percent = (share: number) => `${(share * 100).toFixed(4)}%`;

export function PaneLayout({
  phone,
  lead,
}: {
  readonly phone: boolean;
  /** Back, Forward and the pin at the first pane's strip's start (beside the rail, A1505). */
  readonly lead: ReactNode;
}) {
  const tabs = useWindowTabs();
  const layout = useLayoutState();
  if (!tabs || !layout) return null;
  const { panes, dividers } = paneRects(layout.tree);
  const count = panes.length;
  return (
    <>
      {panes.map((rect, index) => (
        <Pane
          key={rect.group}
          rect={rect}
          view={tabs.group(rect.group)}
          focused={rect.group === layout.focused}
          stacked={isStacked(layout, rect.group)}
          count={count}
          phone={phone}
          lead={index === 0 ? lead : null}
        />
      ))}
      {dividers.map((divider) => (
        <PaneDivider key={divider.split} divider={divider} />
      ))}
    </>
  );
}

function Pane({
  rect,
  view,
  focused,
  stacked,
  count,
  phone,
  lead,
}: {
  readonly rect: PaneRect;
  readonly view: GroupTabs;
  readonly focused: boolean;
  readonly stacked: boolean;
  readonly count: number;
  readonly phone: boolean;
  readonly lead: ReactNode;
}) {
  const tabs = useWindowTabs()!;
  const center = useCommands();
  // The pane's commands: made once for the pane, then told as the focus comes and goes.
  const scope = useMemo(() => paneScope(center, focused), [center]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => scope.setFocused(focused), [scope, focused]);
  const state = useSyncExternalStore(view.subscribe, view.getState, view.getState);
  const [stripEnd, setStripEnd] = useState<HTMLElement | null>(null);
  const [drop, setDrop] = useState<DropZone | null>(null);
  const section = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useEveryOpenNoteList();
  const tab = activeTab(state);
  const { route, params } = routeOf(pagePath(tab));
  const panelId = `tab-panel-${view.id}`;
  const many = count > 1;

  const focusHere = () => {
    if (!view.focused) tabs.focus(view.id);
  };
  // Focus that arrives by the keyboard (Tab, Shift-Tab) moves the pane's focus too; focus put
  // back by a closing dialog or menu doesn't.
  const focusByKey = () => {
    if (performance.now() - tabbedAt < KEY_FOCUS_MS) focusHere();
  };
  // A pane focused by a command (a split, Focus Next Pane) takes the keys' focus too, unless it
  // is in a dialog or outside the panes (the sidebar keeps it). After the frame in which a
  // dialog that ran the command gives focus back.
  useLayoutEffect(() => {
    if (!focused || !many) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const element = section.current;
        const active = document.activeElement;
        if (!element || (active && element.contains(active))) return;
        if (active?.closest('[role="dialog"], [role="menu"], dialog')) return;
        if (active && active !== document.body && !active.closest('.note-pane')) return;
        element
          .querySelector<HTMLElement>('.tab-strip [role="tab"][aria-selected="true"]')
          ?.focus();
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [focused, many]);

  const zoneAt = (event: DragEvent<HTMLElement>): DropZone => {
    const box = panel.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return 'center';
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    if (x > 1 - EDGE) return 'right';
    if (y > 1 - EDGE) return 'bottom';
    if (x < EDGE) return 'left';
    if (y < EDGE) return 'top';
    return 'center';
  };
  const isTabDrag = (event: DragEvent<HTMLElement>) =>
    event.dataTransfer.types.includes(TAB_DRAG_TYPE);

  const style: CSSProperties = {
    left: percent(rect.x),
    top: percent(rect.y),
    width: percent(rect.width),
    height: percent(rect.height),
  };
  return (
    <section
      ref={section}
      className="note-pane"
      data-pane={view.id}
      data-focused={focused ? '' : undefined}
      data-testid="note-pane"
      aria-label={
        many
          ? `Pane: ${pageTitle(pagePath(tab), (id) => list.find((entry) => entry.id === id)?.title)}`
          : undefined
      }
      role={many ? 'region' : undefined}
      style={style}
      onPointerDownCapture={focusHere}
      onFocusCapture={focusByKey}
    >
      <TabsContext.Provider value={view}>
        <CommandsContext.Provider value={scope.commands}>
          {phone ? null : <TabStrip lead={lead} onEnd={setStripEnd} panelId={panelId} />}
          <div
            ref={panel}
            className="tab-panel"
            id={panelId}
            role="tabpanel"
            aria-labelledby={`tab-${state.active}`}
            onDragOverCapture={(event) => {
              if (!isTabDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = 'move';
              const zone = zoneAt(event);
              if (zone !== drop) setDrop(zone);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
            }}
            onDropCapture={(event) => {
              if (!isTabDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              const zone = zoneAt(event);
              setDrop(null);
              const dragged = event.dataTransfer.getData(TAB_DRAG_TYPE);
              if (!dragged) return;
              record('click', DROP_EVENTS[zone]);
              if (zone === 'center') tabs.moveToPane(dragged, view.id);
              else
                tabs.moveToSplit(
                  dragged,
                  view.id,
                  zone === 'left' || zone === 'right' ? 'row' : 'column',
                  zone === 'left' || zone === 'top' ? 'before' : 'after',
                );
            }}
          >
            {stacked && !phone ? (
              <StackedPages
                state={state.tabs}
                active={state.active}
                focused={focused}
                stripEnd={stripEnd}
              />
            ) : (
              <TabStripEnd.Provider value={phone ? null : stripEnd}>
                <ShellPage
                  route={route}
                  params={params}
                  phone={phone}
                  pageKey={`${tab.id}:${tab.index}`}
                  titleNav={false}
                />
              </TabStripEnd.Provider>
            )}
            {drop ? <div className="pane-drop" data-zone={drop} aria-hidden="true" /> : null}
          </div>
        </CommandsContext.Provider>
      </TabsContext.Provider>
    </section>
  );
}

/**
 * Stacked tabs (PEN-368): every tab of the pane side by side, each a column with its title on a
 * spine. The active one is the pane's page: its commands answer, its buttons sit at the strip's
 * end. A click or focus in a column shows its tab.
 */
function StackedPages({
  state,
  active,
  focused,
  stripEnd,
}: {
  readonly state: readonly Tab[];
  readonly active: string;
  readonly focused: boolean;
  readonly stripEnd: HTMLElement | null;
}) {
  const list = useEveryOpenNoteList();
  const titleOf = (id: string) => list.find((entry) => entry.id === id)?.title;
  const scroller = useRef<HTMLDivElement>(null);
  // The active column scrolls into view as it changes.
  useLayoutEffect(() => {
    scroller.current
      ?.querySelector<HTMLElement>(`[data-stack-tab="${CSS.escape(active)}"]`)
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  return (
    <div className="tab-stack" ref={scroller} data-testid="tab-stack">
      {state.map((tab) => (
        <StackedColumn
          key={tab.id}
          tab={tab}
          active={tab.id === active}
          focused={focused && tab.id === active}
          title={pageTitle(pagePath(tab), titleOf)}
          stripEnd={tab.id === active ? stripEnd : null}
        />
      ))}
    </div>
  );
}

function StackedColumn({
  tab,
  active,
  focused,
  title,
  stripEnd,
}: {
  readonly tab: Tab;
  readonly active: boolean;
  readonly focused: boolean;
  readonly title: string;
  readonly stripEnd: HTMLElement | null;
}) {
  const tabs = useWindowTabs()!;
  const center = useCommands();
  const scope = useMemo(() => paneScope(center, focused), [center]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => scope.setFocused(focused), [scope, focused]);
  const { route, params } = routeOf(pagePath(tab));
  const show = () => {
    if (!active) tabs.activate(tab.id);
  };
  return (
    <div
      className="tab-stack-column"
      data-stack-tab={tab.id}
      data-active={active ? '' : undefined}
      data-testid="tab-stack-column"
      onPointerDownCapture={show}
      onFocusCapture={() => {
        if (performance.now() - tabbedAt < KEY_FOCUS_MS) show();
      }}
    >
      <button
        type="button"
        className="tab-stack-spine"
        data-ui="item"
        data-event="panes.stack.spine"
        data-testid="tab-stack-spine"
        aria-pressed={active}
        onClick={show}
      >
        {title}
      </button>
      <div className="tab-stack-page">
        <CommandsContext.Provider value={scope.commands}>
          <PageTab.Provider value={tab.id}>
            <TabStripEnd.Provider value={stripEnd}>
              <ShellPage
                route={route}
                params={params}
                phone={false}
                pageKey={`${tab.id}:${tab.index}`}
                titleNav={false}
              />
            </TabStripEnd.Provider>
          </PageTab.Provider>
        </CommandsContext.Provider>
      </div>
    </div>
  );
}

/** How far an arrow key moves a divider. */
const KEY_STEP = 0.05;

/**
 * A divider between two panes: dragged, or moved with the arrow keys once focused (a separator
 * with its value, as ARIA's window splitter).
 */
function PaneDivider({ divider }: { readonly divider: DividerRect }) {
  const tabs = useWindowTabs()!;
  const [dragging, setDragging] = useState(false);
  const row = divider.direction === 'row';
  const style: CSSProperties = row
    ? { left: percent(divider.x), top: percent(divider.y), height: percent(divider.length) }
    : { top: percent(divider.y), left: percent(divider.x), width: percent(divider.length) };

  const ratioAt = (event: PointerEvent<HTMLElement>): number | null => {
    const box = event.currentTarget.closest('.note-main')?.getBoundingClientRect();
    if (!box) return null;
    const along = row
      ? (event.clientX - box.left) / box.width
      : (event.clientY - box.top) / box.height;
    return (along - divider.origin) / divider.span;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const back = row ? 'ArrowLeft' : 'ArrowUp';
    const ahead = row ? 'ArrowRight' : 'ArrowDown';
    if (event.key !== back && event.key !== ahead && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    event.preventDefault();
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? 1
          : divider.ratio + (event.key === ahead ? KEY_STEP : -KEY_STEP);
    tabs.resize(divider.split, next);
  };
  return (
    <div
      className="pane-divider"
      role="separator"
      tabIndex={0}
      aria-orientation={row ? 'vertical' : 'horizontal'}
      aria-label={row ? 'Resize Panes Side by Side' : 'Resize Panes Above and Below'}
      aria-valuemin={15}
      aria-valuemax={85}
      aria-valuenow={Math.round(divider.ratio * 100)}
      data-event="panes.divider"
      data-testid="pane-divider"
      data-dragging={dragging ? '' : undefined}
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!dragging) return;
        const ratio = ratioAt(event);
        if (ratio !== null) tabs.resize(divider.split, ratio);
      }}
      onPointerUp={(event) => {
        if (!dragging) return;
        setDragging(false);
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      }}
      onKeyDown={onKeyDown}
    />
  );
}
