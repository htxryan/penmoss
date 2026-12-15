/**
 * A base's Table (PEN-269, B9): a column per property the view shows, sorted and filtered from
 * its header (click the name to sort, again to reverse, Shift-click to add it after the current
 * sort; the filter button for that column's conditions in this view), widths dragged at the
 * header's edge and kept in the file, the view's row height, group sections, a summary row, and
 * a keyboard grid. Rows past the screen render as they scroll.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type FilterCondition,
  type QueryResult,
  type Value,
  addColumnCondition,
  BUILT_IN_SUMMARIES,
  canonicalProperty,
  cleanView,
  columnSizeKey,
  columnWidth,
  clearColumn,
  columnConditions,
  directionWords,
  displayText,
  filterOfTree,
  filterTree,
  findProperty,
  newCondition,
  noteProperty,
  ROW_HEIGHTS,
  rowHeightOf,
  showsSummaries,
  sortByColumn,
  withSetting,
} from '@penmoss/core/bases';
import {
  type PropertyOption,
  type PropertySchema,
  type PropertyType,
  type PropertyValue,
  findOption,
} from '@penmoss/core/properties';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { optionHex } from '../notes/options';
import { linkHandler, notePath } from '../router';
import { ContextMenu } from '../shell/ContextMenu';
import { Menu, MenuItem } from '../shell/Menu';
import { ConditionRow } from './FilterBuilder';
import { PropertyCell, TextCell } from './cells';
import { type BuilderContext, kindOf, saveView, useWindowMenu } from './model';
import { BasePopover } from './Popover';
import type { BaseSelection } from './selection';

const GROUP_HEIGHT = 32;
const OVERSCAN = 12;

type Item =
  | { readonly kind: 'group'; readonly index: number }
  | { readonly kind: 'row'; readonly row: QueryResult['rows'][number]; readonly at: number };

export function TableView({
  doc,
  base,
  view,
  result,
  properties,
  context,
  schema,
  titleOf,
  onSave,
  onCreateOption,
  onEditOptions,
  selection,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly result: QueryResult;
  readonly properties: readonly BaseProperty[];
  readonly context: BuilderContext;
  readonly schema: PropertySchema;
  readonly titleOf: (id: string) => string;
  readonly onSave: (noteId: string, name: string, value: PropertyValue, type: PropertyType) => void;
  readonly onCreateOption: (name: string, value: string) => void;
  readonly onEditOptions: (name: string) => void;
  readonly selection?: BaseSelection;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 800 });
  const [filtering, setFiltering] = useState<string | null>(null);
  const [columnMenu, setColumnMenu] = useState<{
    readonly id: string;
    readonly x: number;
    readonly y: number;
    readonly opener: HTMLElement | null;
  } | null>(null);
  const [active, setActive] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [widths, setWidths] = useState<Record<string, number>>({});
  const filterButton = useRef<HTMLButtonElement | null>(null);
  const rowHeight = ROW_HEIGHTS[rowHeightOf(view)];
  const columns = result.columns.map((column) => {
    const property = findProperty(properties, column.id);
    return {
      ...column,
      property,
      width: widths[column.id] ?? columnWidth(view, column.id, property),
      numeric: property?.type === 'number',
    };
  });
  const template = `${selection ? '36px ' : ''}${columns.map((column) => `${column.width}px`).join(' ')}`;

  // Every row and group heading in order, each at a fixed height, for rendering a window.
  const items = useMemo(() => {
    const out: Item[] = [];
    let at = 0;
    if (result.groups) {
      result.groups.forEach((group, index) => {
        out.push({ kind: 'group', index });
        for (const row of group.rows) out.push({ kind: 'row', row, at: at++ });
      });
    } else {
      for (const row of result.rows) out.push({ kind: 'row', row, at: at++ });
    }
    return out;
  }, [result]);
  const dataRows = useMemo(
    () => items.filter((item): item is Extract<Item, { kind: 'row' }> => item.kind === 'row'),
    [items],
  );
  const offsets = useMemo(() => {
    const out: number[] = [];
    let y = 0;
    for (const item of items) {
      out.push(y);
      y += item.kind === 'group' ? GROUP_HEIGHT : rowHeight;
    }
    out.push(y);
    return out;
  }, [items, rowHeight]);
  const total = offsets.at(-1) ?? 0;
  const startY = Math.max(0, scroll.top - OVERSCAN * rowHeight);
  const endY = scroll.top + scroll.height + OVERSCAN * rowHeight;
  let first = 0;
  while (first < items.length && offsets[first + 1]! <= startY) first++;
  let last = first;
  while (last < items.length && offsets[last]! < endY) last++;

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setScroll({ top: element.scrollTop, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The active cell stays in the grid as rows come and go.
  const maxR = dataRows.length - 1;
  const r = Math.min(active.r, Math.max(0, maxR));
  const c = Math.min(active.c, columns.length - 1);

  const focusCell = (row: number, column: number) => {
    setActive({ r: row, c: column });
    const element = scroller.current;
    if (!element) return;
    const index = items.indexOf(dataRows[row]!);
    const top = offsets[index]! + 34;
    const bottom = top + rowHeight;
    if (top < element.scrollTop + 34) element.scrollTop = top - 34;
    else if (bottom > element.scrollTop + element.clientHeight)
      element.scrollTop = bottom - element.clientHeight + 40;
    requestAnimationFrame(() =>
      element
        .querySelector<HTMLElement>(`[role="gridcell"][data-r="${row}"][data-c="${column}"]`)
        ?.focus(),
    );
  };

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.getAttribute('role') !== 'gridcell') return;
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? 400) / rowHeight) - 1);
    const moves: Record<string, [number, number]> = {
      ArrowUp: [r - 1, c],
      ArrowDown: [r + 1, c],
      ArrowLeft: [r, c - 1],
      ArrowRight: [r, c + 1],
      Home: event.metaKey || event.ctrlKey ? [0, 0] : [r, 0],
      End: event.metaKey || event.ctrlKey ? [maxR, columns.length - 1] : [r, columns.length - 1],
      PageUp: [r - page, c],
      PageDown: [r + page, c],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      focusCell(
        Math.max(0, Math.min(maxR, move[0])),
        Math.max(0, Math.min(columns.length - 1, move[1])),
      );
      return;
    }
    if (event.key === 'Enter' || event.key === 'F2') {
      const control = target.querySelector<HTMLElement>('a, button, input');
      if (!control) return;
      event.preventDefault();
      if (control instanceof HTMLInputElement && control.type === 'checkbox') control.click();
      else if (control instanceof HTMLAnchorElement) control.click();
      else control.click();
    } else if (event.key === ' ') {
      const check = target.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (check) {
        event.preventDefault();
        check.click();
      }
    }
  };

  // Sorting and hiding from a header.
  const sorts = view.sort ?? [];
  const sortBy = (id: string, add: boolean) =>
    saveView(doc, cleanView({ ...view, sort: sortByColumn(view, id, add) }));
  const closeColumnMenu = () => {
    const opener = columnMenu?.opener ?? null;
    setColumnMenu(null);
    if (opener?.isConnected) opener.focus();
  };
  const hideColumn = (id: string) => {
    const current = view.order?.length ? view.order : columns.map((column) => column.id);
    const target = canonicalProperty(id);
    const idx = columns.findIndex((column) => column.id === id);
    const next = current.filter((each) => each !== id && canonicalProperty(each) !== target);
    const remaining = columns.filter((column) => column.id !== id);
    const fallbackId = remaining[Math.max(0, Math.min(idx, remaining.length - 1))]?.id ?? null;
    saveView(doc, cleanView({ ...view, order: next.length ? next : ['file.name'] }));
    setColumnMenu(null);
    if (fallbackId) {
      requestAnimationFrame(() => {
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(fallbackId)
            : fallbackId.replace(/["\\]/g, '\\$&');
        scroller.current
          ?.querySelector<HTMLElement>(`[role="columnheader"][data-column="${escaped}"] .bx-hsort`)
          ?.focus();
      });
    }
  };

  // Column widths: dragged at the header's right edge, kept in the file when let go.
  const startResize = (id: string, event: PointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = columns.find((column) => column.id === id)!.width;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    let width = startWidth;
    const onMove = (move: globalThis.PointerEvent) => {
      width = Math.max(60, Math.min(800, Math.round(startWidth + move.clientX - startX)));
      setWidths((current) => ({ ...current, [id]: width }));
    };
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      saveWidth(id, width);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };
  const saveWidth = (id: string, width: number) => {
    const current = view.settings?.['columnSize'];
    const sizes =
      current && typeof current === 'object' && !Array.isArray(current)
        ? { ...(current as Record<string, number>) }
        : {};
    Object.defineProperty(sizes, columnSizeKey(id), {
      value: width,
      enumerable: true,
      writable: true,
    });
    saveView(doc, withSetting(view, 'columnSize', sizes));
    setWidths((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)),
    );
  };
  const resizeByKey = (id: string, event: KeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? 40 : 10;
    const width = columns.find((column) => column.id === id)!.width;
    if (event.key === 'ArrowLeft') saveWidth(id, Math.max(60, width - step));
    else if (event.key === 'ArrowRight') saveWidth(id, Math.min(800, width + step));
    else return;
    event.preventDefault();
  };

  const viewTree = filterTree(view.filters);
  const sumOpen = showsSummaries(view);

  const cellOf = (row: QueryResult['rows'][number], column: (typeof columns)[number]) => {
    const value: Value = row.values[column.id] ?? null;
    const error = row.errors?.[column.id];
    const hasKeyColumn = columns.some((each) => each.id === 'file.key');
    if (column.id === 'file.key') {
      const text = displayText(value);
      return text ? <span className="pm-key-chip">{text}</span> : null;
    }
    if (column.id === 'file.name' || column.id === 'file.basename') {
      return (
        <a
          data-ui="item"
          className="bx-title"
          href={notePath(row.file.id)}
          tabIndex={-1}
          data-event="base.cell.open"
          onClick={linkHandler(notePath(row.file.id))}
        >
          <Icon name="file" size={14} />
          {row.file.key && !hasKeyColumn ? (
            <span className="pm-key-chip">{row.file.key}</span>
          ) : null}
          <span data-user-text="">{titleOf(row.file.id)}</span>
        </a>
      );
    }
    const name = noteProperty(column.id);
    if (name === null || error) return <TextCell value={value} {...(error ? { error } : {})} />;
    const type: PropertyType = column.property?.type ?? 'text';
    return (
      <PropertyCell
        name={name}
        label={`${column.label} of ${titleOf(row.file.id)}`}
        type={type}
        value={row.file.properties[name]}
        shown={value}
        options={schema[name]?.options ?? []}
        onSave={(next) => onSave(row.file.id, name, next, type)}
        onCreateOption={(text) => onCreateOption(name, text)}
        onEditOptions={() => onEditOptions(name)}
      />
    );
  };

  const summaryCells = (summaries: QueryResult['summaries'], own: boolean) =>
    columns.map((column) => {
      const cell = summaries[column.id];
      const text = cell ? (cell.error ? 'Error' : displayText(cell.value)) : '';
      return (
        <div
          key={column.id}
          role="gridcell"
          className={column.numeric ? 'bx-td bx-sum bx-num' : 'bx-td bx-sum'}
        >
          {own ? (
            <SummaryMenu
              base={base}
              column={column.label}
              current={cell?.name ?? null}
              text={cell ? `${cell.name}: ${text}` : ''}
              onPick={(name) => {
                const next: Record<string, string> = { ...view.summaries };
                if (name === null) delete next[column.id];
                else Object.defineProperty(next, column.id, { value: name, enumerable: true });
                saveView(
                  doc,
                  cleanView({ ...view, summaries: Object.keys(next).length ? next : undefined }),
                );
              }}
            />
          ) : (
            <span data-tip={cell?.error}>{cell ? `${cell.name}: ${text}` : ''}</span>
          )}
        </div>
      );
    });

  const rendered = items.slice(first, last);
  const rowStyle: CSSProperties = { gridTemplateColumns: template, height: rowHeight };
  return (
    <div
      ref={scroller}
      className="bx-body bx-tablebody"
      data-testid="base-table-body"
      onScroll={(event) =>
        setScroll({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })
      }
    >
      <div
        className="bx-grid"
        role="grid"
        aria-label={`${view.name}, Table`}
        aria-rowcount={dataRows.length + 1}
        aria-colcount={columns.length}
        data-testid="base-table"
        data-row-height={rowHeightOf(view)}
        onKeyDown={onGridKeyDown}
      >
        <div className="bx-row bx-headrow" role="row" style={{ gridTemplateColumns: template }}>
          {selection ? (
            <div className="bx-th bx-sel-th" role="columnheader">
              <input
                type="checkbox"
                className="bx-selcheck"
                aria-label="Select All Rows"
                data-event="base.bulk.select-all"
                data-testid="base-select-all"
                checked={selection.allSelected}
                ref={(el) => {
                  if (el) el.indeterminate = selection.someSelected;
                }}
                onChange={() => selection.toggleAll()}
              />
            </div>
          ) : null}
          {columns.map((column, index) => {
            const at = sorts.findIndex((sort) => sort.property === column.id);
            const sort = at >= 0 ? sorts[at]! : null;
            const [asc, desc] = directionWords(column.property);
            const said = sort ? (sort.direction === 'ASC' ? asc : desc) : null;
            const conditions = columnConditions(viewTree, column.id);
            const isFormula = column.id.startsWith('formula.');
            return (
              <div
                key={column.id}
                role="columnheader"
                className={column.numeric ? 'bx-th bx-num' : 'bx-th'}
                aria-sort={
                  at === 0 ? (sort!.direction === 'ASC' ? 'ascending' : 'descending') : undefined
                }
                data-sorted={sort ? 'true' : undefined}
                data-testid="base-column"
                data-column={column.id}
                onContextMenu={(event) => {
                  if ((event.target as HTMLElement).closest('.bx-pop')) return;
                  event.preventDefault();
                  const opener =
                    (event.target as HTMLElement).closest<HTMLElement>('button') ??
                    event.currentTarget.querySelector<HTMLElement>('.bx-hsort');
                  setColumnMenu({
                    id: column.id,
                    x: event.clientX,
                    y: event.clientY,
                    opener,
                  });
                }}
                onKeyDown={(event) => {
                  if ((event.target as HTMLElement).closest('.bx-pop')) return;
                  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault();
                    const rect = event.currentTarget.getBoundingClientRect();
                    const opener =
                      (event.target as HTMLElement).closest<HTMLElement>('button, [tabindex]') ??
                      event.currentTarget.querySelector<HTMLElement>('.bx-hsort');
                    setColumnMenu({
                      id: column.id,
                      x: rect.left + 8,
                      y: rect.bottom,
                      opener,
                    });
                  }
                }}
              >
                <button
                  data-ui="item"
                  type="button"
                  className="bx-hsort"
                  data-event="base.column.sort"
                  aria-label={`Sort by ${column.label}${said ? `, sorted ${said}` : ''}`}
                  data-tip={
                    sort
                      ? `Sorted ${said}. Click to reverse; Shift-click keeps the other sorts.`
                      : `Sort by ${column.label}. Shift-click to add it after the current sort.`
                  }
                  onClick={(event) => sortBy(column.id, event.shiftKey)}
                >
                  {isFormula ? (
                    <span className="bx-fx" aria-hidden="true">
                      ƒx
                    </span>
                  ) : null}
                  <span className="bx-hlabel" data-user-text="">
                    {column.label}
                  </span>
                  {sort ? (
                    <span className="bx-arrow" aria-hidden="true">
                      <Icon name={sort.direction === 'ASC' ? 'chevU' : 'chevD'} size={12} />
                    </span>
                  ) : null}
                  {sort && sorts.length > 1 ? (
                    <span className="bx-rank" aria-hidden="true">
                      {at + 1}
                    </span>
                  ) : null}
                </button>
                <button
                  data-ui="item"
                  type="button"
                  className="icon-btn bx-hfilter"
                  data-on={conditions.length ? 'true' : undefined}
                  data-event="base.column.filter"
                  aria-haspopup="dialog"
                  aria-expanded={filtering === column.id}
                  aria-label={`Filter ${column.label}${
                    conditions.length
                      ? ` (${conditions.length} ${conditions.length === 1 ? 'condition' : 'conditions'})`
                      : ''
                  }`}
                  data-tip={`Filter ${column.label}`}
                  onClick={(event) => {
                    filterButton.current = event.currentTarget;
                    setFiltering(filtering === column.id ? null : column.id);
                  }}
                >
                  <Icon name="filter" size={13} />
                </button>
                <span
                  className="bx-resize"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Width of ${column.label}`}
                  aria-valuenow={column.width}
                  aria-valuemin={60}
                  aria-valuemax={800}
                  tabIndex={0}
                  data-event="base.column.resize"
                  onPointerDown={(event) => startResize(column.id, event)}
                  onKeyDown={(event) => resizeByKey(column.id, event)}
                />
                {filtering === column.id ? (
                  <ColumnFilter
                    label={column.label}
                    property={column.id}
                    viewName={view.name}
                    tree={viewTree}
                    context={context}
                    right={index >= columns.length / 2}
                    opener={filterButton}
                    onChange={(tree) =>
                      saveView(doc, cleanView({ ...view, filters: filterOfTree(tree) }))
                    }
                    onClose={() => setFiltering(null)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <div style={{ height: offsets[first] ?? 0 }} aria-hidden="true" />
        {rendered.map((item) => {
          if (item.kind === 'group') {
            const group = result.groups![item.index]!;
            const by = view.groupBy!.property;
            const name = noteProperty(by);
            const options = name ? (schema[name]?.options ?? []) : [];
            return (
              <div
                key={`g${item.index}`}
                className="bx-group"
                role="row"
                data-testid="base-group"
                style={{ height: GROUP_HEIGHT }}
              >
                <span role="gridcell" className="bx-grouplabel">
                  {group.label === '' ? (
                    <span>No {findProperty(properties, by)?.label ?? by}</span>
                  ) : options.length ? (
                    <span
                      className="opt-chip"
                      style={{ '--opt': optionColour(options, group.label) } as CSSProperties}
                    >
                      <span className="opt-chip-text" data-user-text="">
                        {group.label}
                      </span>
                    </span>
                  ) : (
                    <span data-user-text="">{group.label}</span>
                  )}
                  <span className="t-meta">{group.rows.length}</span>
                  {sumOpen && Object.keys(group.summaries).length ? (
                    <span className="bx-groupsums t-meta">
                      {Object.entries(group.summaries)
                        .map(
                          ([id, cell]) =>
                            `${findProperty(properties, id)?.label ?? id} ${cell.name}: ${cell.error ? 'Error' : displayText(cell.value)}`,
                        )
                        .join(' · ')}
                    </span>
                  ) : null}
                </span>
              </div>
            );
          }
          const { row, at } = item;
          const isSelected = selection?.selected.has(row.file.id) ?? false;
          return (
            <div
              key={row.id}
              className="bx-row"
              role="row"
              aria-rowindex={at + 2}
              aria-selected={selection ? isSelected : undefined}
              data-testid="base-row"
              data-note={row.file.id}
              data-selected={isSelected ? 'true' : undefined}
              style={rowStyle}
              onClick={(event) => {
                if (!selection) return;
                if (!(event.metaKey || event.ctrlKey || event.shiftKey)) return;
                if ((event.target as HTMLElement).closest('a, button, input, select')) return;
                event.preventDefault();
                selection.toggle(row.file.id, event.shiftKey);
              }}
            >
              {selection ? (
                <div className="bx-td bx-sel-td" role="gridcell">
                  <input
                    type="checkbox"
                    className="bx-selcheck"
                    aria-label={`Select ${titleOf(row.file.id)}`}
                    data-event="base.bulk.select"
                    data-testid="base-row-select"
                    checked={isSelected}
                    onClick={(event) => {
                      event.stopPropagation();
                      selection.toggle(row.file.id, event.shiftKey);
                    }}
                    onChange={() => undefined}
                  />
                </div>
              ) : null}
              {columns.map((column, index) => (
                <div
                  key={column.id}
                  role="gridcell"
                  className={column.numeric ? 'bx-td bx-num' : 'bx-td'}
                  tabIndex={at === r && index === c ? 0 : -1}
                  data-r={at}
                  data-c={index}
                  data-column={column.id}
                  onFocus={() => {
                    if (at !== r || index !== c) setActive({ r: at, c: index });
                  }}
                  onMouseDown={() => setActive({ r: at, c: index })}
                >
                  {cellOf(row, column)}
                </div>
              ))}
            </div>
          );
        })}
        <div style={{ height: total - (offsets[last] ?? total) }} aria-hidden="true" />
        {result.rows.length === 0 ? (
          <p className="bx-empty t-help" data-testid="base-empty">
            No notes match this view’s filter.
          </p>
        ) : null}
        {sumOpen ? (
          <div
            className="bx-row bx-sumrow"
            role="row"
            data-testid="base-summaries"
            style={{ gridTemplateColumns: template }}
          >
            {selection ? <div className="bx-td bx-sel-td" aria-hidden="true" /> : null}
            {summaryCells(result.summaries, true)}
          </div>
        ) : null}
      </div>
      {columnMenu ? (
        <ContextMenu
          label="Column Options"
          x={columnMenu.x}
          y={columnMenu.y}
          onClose={closeColumnMenu}
        >
          <MenuItem
            icon="eyeOff"
            data-event="base.column.hide"
            disabled={
              columnMenu.id === 'file.name' ||
              columnMenu.id === 'file.basename' ||
              columns.length <= 1
            }
            onClick={() => hideColumn(columnMenu.id)}
          >
            Hide Column
          </MenuItem>
        </ContextMenu>
      ) : null}
    </div>
  );
}

function optionColour(options: readonly PropertyOption[], value: string): string {
  return optionHex(findOption(options, value)?.colour);
}

/** A column's summary: a menu of the built-in ones and the base's own, and None. */
function SummaryMenu({
  base,
  column,
  current,
  text,
  onPick,
}: {
  readonly base: BaseDefinition;
  readonly column: string;
  readonly current: string | null;
  readonly text: string;
  readonly onPick: (name: string | null) => void;
}) {
  const own = Object.keys(base.summaries);
  const { anchor, style, onOpenChange } = useWindowMenu();
  return (
    <div ref={anchor} className="bx-winmenu" style={style}>
      <Menu
        label={`Summary of ${column}`}
        icon="sparkle"
        className="bx-sumbtn"
        onOpenChange={onOpenChange}
        data-event="base.summary.open"
        face={
          <>
            <span className="sr-only">Summary of {column}: </span>
            {text ? <span>{text}</span> : <span className="bx-sumhint">Summarise</span>}
          </>
        }
      >
        <MenuItem data-event="base.summary.pick" onClick={() => onPick(null)}>
          None
        </MenuItem>
        {BUILT_IN_SUMMARIES.map((name) => (
          <MenuItem
            key={name}
            data-event="base.summary.pick"
            aria-current={current === name ? 'true' : undefined}
            onClick={() => onPick(name)}
            hint={current === name ? <Icon name="check" size={14} className="bx-check" /> : null}
          >
            {name}
          </MenuItem>
        ))}
        {own.length ? <div className="menu-sep" role="separator" /> : null}
        {own.map((name) => (
          <MenuItem
            key={name}
            data-event="base.summary.pick"
            onClick={() => onPick(name)}
            hint={current === name ? <Icon name="check" size={14} className="bx-check" /> : null}
          >
            <span data-user-text="">{name}</span>
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

/** A column's filter: its conditions in this view's filter, added, changed and cleared here. */
function ColumnFilter({
  label,
  property,
  viewName,
  tree,
  context,
  right,
  opener,
  onChange,
  onClose,
}: {
  readonly label: string;
  readonly property: string;
  readonly viewName: string;
  readonly tree: ReturnType<typeof filterTree>;
  readonly context: BuilderContext;
  readonly right: boolean;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onChange: (tree: ReturnType<typeof filterTree>) => void;
  readonly onClose: () => void;
}) {
  const places = columnConditions(tree, property);
  const set = (index: number, next: FilterCondition | null) =>
    onChange({
      ...tree,
      items:
        next === null
          ? tree.items.filter((_, at) => at !== index)
          : tree.items.map((item, at) => (at === index ? next : item)),
    });
  return (
    <BasePopover
      label={`Filter ${label}`}
      title={
        <>
          Filter <span data-user-text="">{label}</span>
        </>
      }
      dialog="baseColumnFilter"
      opener={opener}
      className={right ? 'bx-colpop bx-popright' : 'bx-colpop'}
      testId="base-column-filter"
      onClose={onClose}
    >
      {places.map((index) => (
        <ConditionRow
          key={index}
          condition={tree.items[index] as FilterCondition}
          context={context}
          fixedProperty
          typed="baseColumnFilter"
          onChange={(next) => set(index, next)}
          onRemove={() => set(index, null)}
        />
      ))}
      {places.length === 0 ? (
        <p className="t-help bx-noconds">No condition on {label} yet.</p>
      ) : null}
      <div className="bx-acts">
        <button
          data-ui="submit"
          type="button"
          className="btn quiet"
          data-event="base.column.add-condition"
          onClick={() =>
            onChange(addColumnCondition(tree, newCondition(property, kindOf(context, property))))
          }
        >
          <Icon name="plus" size={14} />
          Add Condition
        </button>
        {places.length ? (
          <button
            data-ui="submit"
            type="button"
            className="btn quiet"
            data-event="base.column.clear"
            onClick={() => onChange(clearColumn(tree, property))}
          >
            Clear
          </button>
        ) : null}
      </div>
      <p className="t-help bx-foot">
        Only {viewName} filters this way. Base Settings filters every view.
      </p>
    </BasePopover>
  );
}
