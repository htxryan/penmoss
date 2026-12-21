/**
 * Table footer summary row and per-column summary picker for `TableView` (PEN-269, PEN-409).
 */
import {
  type BaseDefinition,
  type BaseView,
  type QueryResult,
  BUILT_IN_SUMMARIES,
  cleanView,
  displayText,
} from '@penmoss/core/bases';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { Menu, MenuItem } from '../shell';
import { saveView } from './model';
import type { TableColumn } from './TableHeader';

export function TableSummaryRow({
  doc,
  base,
  view,
  columns,
  summaries,
  template,
  hasSelection,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly columns: readonly TableColumn[];
  readonly summaries: QueryResult['summaries'];
  readonly template: string;
  readonly hasSelection: boolean;
}) {
  return (
    <div
      className="bx-row bx-sumrow"
      role="row"
      data-testid="base-summaries"
      style={{ gridTemplateColumns: template }}
    >
      {hasSelection ? <div className="bx-td bx-sel-td" aria-hidden="true" /> : null}
      {columns.map((column) => {
        const cell = summaries[column.id];
        const text = cell ? (cell.error ? 'Error' : displayText(cell.value)) : '';
        return (
          <div
            key={column.id}
            role="gridcell"
            className={column.numeric ? 'bx-td bx-sum bx-num' : 'bx-td bx-sum'}
          >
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
          </div>
        );
      })}
    </div>
  );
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
  return (
    <Menu
      fixed
      label={`Summary of ${column}`}
      icon="sparkle"
      className="bx-sumbtn"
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
  );
}
