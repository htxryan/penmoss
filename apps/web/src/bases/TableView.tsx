/**
 * A base's Table (PEN-269, B9): a column per property the view shows, sorted and filtered from
 * its header, widths dragged at the header's edge and kept in the file, the view's row height,
 * group sections, a summary row, and a keyboard grid. Rows past the screen render as they scroll.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type QueryResult,
  type Value,
  canonicalProperty,
  cleanView,
  columnWidth,
  displayText,
  findProperty,
  noteProperty,
  ROW_HEIGHTS,
  rowHeightOf,
  showsSummaries,
  sortByColumn,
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
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { KeyChip } from '../notes';
import { optionHex } from '../properties';
import { linkHandler, notePath } from '../router';
import { ContextMenu, MenuItem, useVirtualWindow } from '../shell';
import { PropertyCell, TextCell } from './cells';
import { type BuilderContext, saveView } from './model';
import type { BaseSelection } from './selection';
import { useColumnResize } from './table-column-resize';
import { useTableGridKeys } from './table-grid-keys';
import { type ColumnMenuRequest, type TableColumn, TableHeader } from './TableHeader';
import { TableSummaryRow } from './TableSummary';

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
  const [columnMenu, setColumnMenu] = useState<ColumnMenuRequest | null>(null);
  const rowHeight = ROW_HEIGHTS[rowHeightOf(view)];

  const baseWidths = result.columns.map((column) => {
    const property = findProperty(properties, column.id);
    return {
      ...column,
      property,
      baseWidth: columnWidth(view, column.id, property),
      numeric: property?.type === 'number',
    };
  });
  const { widths, startResize, resizeByKey } = useColumnResize({
    doc,
    view,
    widthOf: (id) => {
      const col = baseWidths.find((column) => column.id === id)!;
      return widths[id] ?? col.baseWidth;
    },
  });
  const columns: TableColumn[] = baseWidths.map((column) => ({
    ...column,
    width: widths[column.id] ?? column.baseWidth,
  }));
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

  const { first, last, topSpacer, bottomSpacer } = useVirtualWindow({
    mode: 'self',
    ref: scroller,
    offsets,
    overscanPx: OVERSCAN * rowHeight,
  });

  const { r, c, setActive, onGridKeyDown } = useTableGridKeys({
    scroller,
    items,
    dataRows,
    offsets,
    rowHeight,
    columnCount: columns.length,
    onClear: (at, index) => {
      const row = dataRows[at]?.row;
      const column = columns[index];
      const name = column && noteProperty(column.id);
      if (!row || !name || row.errors?.[column.id]) return;
      const type: PropertyType = column.property?.type ?? 'text';
      const was = row.file.properties[name];
      if (type === 'checkbox' || type === 'other' || was === undefined || was === null) return;
      onSave(row.file.id, name, type === 'multiselect' || type === 'list' ? [] : null, type);
    },
  });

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

  const sumOpen = showsSummaries(view);
  const cellOf = (row: QueryResult['rows'][number], column: TableColumn) => {
    const value: Value = row.values[column.id] ?? null;
    const error = row.errors?.[column.id];
    const hasKeyColumn = columns.some((each) => each.id === 'file.key');
    if (column.id === 'file.key') {
      const text = displayText(value);
      return text ? <KeyChip text={text} /> : null;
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
          {row.file.key && !hasKeyColumn ? <KeyChip text={row.file.key} /> : null}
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

  const rendered = items.slice(first, last);
  const rowStyle: CSSProperties = { gridTemplateColumns: template, height: rowHeight };
  return (
    <div ref={scroller} className="bx-body bx-tablebody" data-testid="base-table-body">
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
        <TableHeader
          doc={doc}
          view={view}
          columns={columns}
          template={template}
          context={context}
          {...(selection ? { selection } : {})}
          onSortBy={sortBy}
          onColumnMenu={setColumnMenu}
          onStartResize={startResize}
          onResizeByKey={resizeByKey}
        />
        <div style={{ height: topSpacer }} aria-hidden="true" />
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
        <div style={{ height: bottomSpacer }} aria-hidden="true" />
        {result.rows.length === 0 ? (
          <p className="bx-empty t-help" data-testid="base-empty">
            No notes match this view’s filter.
          </p>
        ) : null}
        {sumOpen ? (
          <TableSummaryRow
            doc={doc}
            base={base}
            view={view}
            columns={columns}
            summaries={result.summaries}
            template={template}
            hasSelection={Boolean(selection)}
          />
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
