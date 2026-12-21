/**
 * Table header row and per-column filter popover for `TableView` (PEN-269, PEN-409): select-all
 * checkbox, sortable column titles, filter popovers, resize handles, and column context menu hooks.
 */
import {
  type BaseProperty,
  type BaseView,
  type FilterCondition,
  type QueryResult,
  addColumnCondition,
  cleanView,
  clearColumn,
  columnConditions,
  directionWords,
  filterOfTree,
  filterTree,
  newCondition,
} from '@penmoss/core/bases';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { ConditionRow } from './FilterBuilder';
import { type BuilderContext, kindOf, saveView } from './model';
import { BasePopover } from './Popover';
import type { BaseSelection } from './selection';

export type TableColumn = QueryResult['columns'][number] & {
  readonly property: BaseProperty | undefined;
  readonly width: number;
  readonly numeric: boolean;
};

export interface ColumnMenuRequest {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly opener: HTMLElement | null;
}

export function TableHeader({
  doc,
  view,
  columns,
  template,
  context,
  selection,
  onSortBy,
  onColumnMenu,
  onStartResize,
  onResizeByKey,
}: {
  readonly doc: Y.Doc;
  readonly view: BaseView;
  readonly columns: readonly TableColumn[];
  readonly template: string;
  readonly context: BuilderContext;
  readonly selection?: BaseSelection;
  readonly onSortBy: (id: string, add: boolean) => void;
  readonly onColumnMenu: (request: ColumnMenuRequest) => void;
  readonly onStartResize: (id: string, event: PointerEvent<HTMLSpanElement>) => void;
  readonly onResizeByKey: (id: string, event: KeyboardEvent<HTMLSpanElement>) => void;
}) {
  const [filtering, setFiltering] = useState<string | null>(null);
  const filterButton = useRef<HTMLButtonElement | null>(null);
  const sorts = view.sort ?? [];
  const viewTree = filterTree(view.filters);

  return (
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
              onColumnMenu({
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
                onColumnMenu({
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
              onClick={(event) => onSortBy(column.id, event.shiftKey)}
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
              onPointerDown={(event) => onStartResize(column.id, event)}
              onKeyDown={(event) => onResizeByKey(column.id, event)}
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
