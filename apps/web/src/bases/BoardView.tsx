/**
 * A Board (PEN-270, Obsidian's `kanban`): a lane for each value of the view's grouping, in its
 * order, with a None lane; each card a note with the view's fields. Dragging a card to another
 * lane, or Move To in its menu, sets the property (or moves the note to that folder, when the lanes
 * are folders); cards grouped by a formula or another file fact stay where they are.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type Lane,
  type QueryResult,
  boardLanes,
  displayText,
  findProperty,
  isList,
  LANE_WIDTHS,
  laneKind,
  laneWidthOf,
  noteProperty,
  propertyLabel,
} from '@penmoss/core/bases';
import { type PropertySchema, isChoiceType } from '@penmoss/core/properties';
import { Icon } from '@penmoss/ui/icons';
import { useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { OptionChip } from '../notes/OptionPicker';
import { linkHandler, notePath } from '../router';
import { Menu, MenuItem } from '../shell/Menu';
import { useWindowMenu } from './model';
import type { BaseSelection } from './selection';
import { KeyChip } from '../notes/KeyChip';

type QueryRow = QueryResult['rows'][number];

/** The data a dragged card carries: its note's id, or JSON array of ids for multi-card drag. */
const CARD = 'application/x-penmoss-card';
const CARD_MULTI = 'application/x-penmoss-cards';

export function BoardView({
  base,
  view,
  result,
  properties,
  schema,
  titleOf,
  onMove,
  onMoveMany,
  onNewNote,
  onOpenInTab,
  onChooseLanes,
  selection,
}: {
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly result: QueryResult;
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly titleOf: (id: string) => string;
  /** A card moved to another lane. */
  readonly onMove: (fileId: string, lane: Lane) => void;
  /** Multiple selected cards dragged together to another lane (PEN-352). */
  readonly onMoveMany?: (fileIds: readonly string[], lane: Lane) => void;
  readonly onNewNote: (lane: Lane) => void;
  readonly onOpenInTab: (fileId: string) => void;
  /** Opens View Settings…, where Lanes From is chosen. */
  readonly onChooseLanes: () => void;
  readonly selection?: BaseSelection;
}) {
  const [dragging, setDragging] = useState<readonly string[]>([]);
  const [over, setOver] = useState<number | null>(null);
  const by = view.groupBy?.property;
  if (!by) {
    return (
      <div className="bx-body" data-testid="base-board">
        <div className="bx-empty t-help">
          <p>A Board needs a property for its lanes.</p>
          <button
            type="button"
            className="btn"
            data-ui="submit"
            data-event="base.board.choose-lanes"
            onClick={onChooseLanes}
          >
            Choose Lanes From…
          </button>
        </div>
      </div>
    );
  }
  const name = noteProperty(by);
  const options = name && isChoiceType(schema[name]?.type) ? (schema[name]?.options ?? []) : [];
  const lanes = boardLanes(result, view, options);
  const kind = laneKind(by);
  const label = findProperty(properties, by)?.label ?? propertyLabel(base, by);
  const laneName = (lane: Lane) => (lane.key === null ? `No ${label}` : lane.label);
  // The property's name is the person's own words, so the app's Title Case leaves it as it is.
  const laneTitle = (lane: Lane): ReactNode =>
    lane.key === null ? (
      <>
        No <span data-user-text="">{label}</span>
      </>
    ) : (
      <span data-user-text="">{lane.label}</span>
    );
  const fields = (view.order ?? ['file.name']).filter(
    (id) => id !== 'file.name' && id !== by && noteProperty(id) !== name,
  );
  const width = LANE_WIDTHS[laneWidthOf(view)];

  const drop = (event: DragEvent, lane: Lane) => {
    event.preventDefault();
    const rawMulti = event.dataTransfer.getData(CARD_MULTI);
    let ids: string[] = [];
    if (rawMulti) {
      try {
        const parsed = JSON.parse(rawMulti) as unknown;
        if (Array.isArray(parsed)) ids = parsed.filter((x): x is string => typeof x === 'string');
      } catch {
        // Fallback to single card below.
      }
    }
    if (ids.length === 0) {
      const single = event.dataTransfer.getData(CARD);
      ids = single ? [single] : [...dragging];
    }
    setDragging([]);
    setOver(null);
    moveAll(ids, lane);
  };

  /** Moves cards to a lane, skipping those already in it: one batch when there are several. */
  const moveAll = (ids: readonly string[], lane: Lane) => {
    const moving = ids.filter((id) => !lane.rows.some((row) => row.file.id === id));
    if (moving.length === 0) return;
    if (moving.length > 1 && onMoveMany) onMoveMany(moving, lane);
    else for (const id of moving) onMove(id, lane);
  };

  /** A selected card carries the rest of the selection with it, by drag or by Move To. */
  const batchOf = (id: string): readonly string[] =>
    selection && selection.selected.has(id) && selection.ids.length > 1 ? selection.ids : [id];

  return (
    <div className="bx-body bx-boardbody" data-testid="base-board">
      <div
        className="bx-lanes"
        style={{ '--bx-lane': `${width}px` } as CSSProperties}
        aria-label={`${view.name}, Board, Lanes From ${label}`}
      >
        {lanes.map((lane, index) => (
          <section
            key={lane.key === null ? '\0none' : `${index}:${laneName(lane)}`}
            className={over === index && dragging.length > 0 ? 'bx-lane bx-over' : 'bx-lane'}
            aria-label={`${laneName(lane)}, ${lane.rows.length} ${lane.rows.length === 1 ? 'Note' : 'Notes'}`}
            data-testid="base-lane"
            data-lane={lane.key === null ? '' : lane.label}
            onDragOver={(event) => {
              if (dragging.length === 0 || kind === 'fixed') return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              if (over !== index) setOver(index);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(event) => drop(event, lane)}
          >
            <header className="bx-lanehead">
              {lane.key === null ? (
                <span className="t-row-label">{laneTitle(lane)}</span>
              ) : options.length ? (
                <OptionChip value={lane.label} options={options} />
              ) : (
                <span className="t-row-label" data-user-text="">
                  {lane.label}
                </span>
              )}
              <span className="t-meta">{lane.rows.length}</span>
            </header>
            <div className="bx-lanecards">
              {lane.rows.map((row) => (
                <BoardCard
                  key={row.file.id}
                  row={row}
                  title={titleOf(row.file.id)}
                  fields={fields}
                  properties={properties}
                  schema={schema}
                  base={base}
                  dragging={dragging.includes(row.file.id)}
                  selected={selection?.selected.has(row.file.id) ?? false}
                  selecting={(selection?.ids.length ?? 0) > 0}
                  targets={kind === 'fixed' ? [] : lanes.filter((each) => each !== lane)}
                  laneTitle={laneTitle}
                  onToggleSelect={
                    selection ? (shift) => selection.toggle(row.file.id, shift) : undefined
                  }
                  onDragStart={(event) => {
                    if (kind === 'fixed') return;
                    const batch = [...batchOf(row.file.id)];
                    event.dataTransfer.setData(CARD, row.file.id);
                    if (batch.length > 1) {
                      event.dataTransfer.setData(CARD_MULTI, JSON.stringify(batch));
                    }
                    event.dataTransfer.effectAllowed = 'move';
                    setDragging(batch);
                  }}
                  onDragEnd={() => {
                    setDragging([]);
                    setOver(null);
                  }}
                  onMove={(target) => moveAll(batchOf(row.file.id), target)}
                  onOpenInTab={() => onOpenInTab(row.file.id)}
                />
              ))}
            </div>
            {kind === 'fixed' ? null : (
              <button
                type="button"
                className="bx-lanenew"
                data-ui="submit"
                data-event="base.board.new-note"
                aria-label={`New Note in ${laneName(lane)}`}
                onClick={() => onNewNote(lane)}
              >
                <Icon name="plus" size={14} />
                New Note
              </button>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function BoardCard({
  row,
  title,
  fields,
  properties,
  schema,
  base,
  dragging,
  selected,
  selecting,
  targets,
  laneTitle,
  onToggleSelect,
  onDragStart,
  onDragEnd,
  onMove,
  onOpenInTab,
}: {
  readonly row: QueryRow;
  readonly title: string;
  readonly fields: readonly string[];
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly base: BaseDefinition;
  readonly dragging: boolean;
  readonly selected: boolean;
  readonly selecting: boolean;
  readonly targets: readonly Lane[];
  readonly laneTitle: (lane: Lane) => ReactNode;
  readonly onToggleSelect?: ((shift: boolean) => void) | undefined;
  readonly onDragStart: (event: DragEvent) => void;
  readonly onDragEnd: () => void;
  readonly onMove: (lane: Lane) => void;
  readonly onOpenInTab: () => void;
}) {
  const { anchor, style, onOpenChange } = useWindowMenu(192);
  return (
    <article
      className={dragging ? 'bx-card bx-dragging' : 'bx-card'}
      draggable={targets.length > 0}
      data-testid="base-card"
      data-note={row.file.id}
      data-selected={selected ? 'true' : undefined}
      data-selecting={selecting ? 'true' : undefined}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={(event) => {
        if (!onToggleSelect) return;
        if (!(event.metaKey || event.ctrlKey || event.shiftKey)) return;
        if ((event.target as HTMLElement).closest('a, button, input')) return;
        event.preventDefault();
        onToggleSelect(event.shiftKey);
      }}
    >
      {onToggleSelect ? (
        <input
          type="checkbox"
          className="bx-card-sel"
          aria-label={`Select ${title}`}
          data-event="base.bulk.select"
          data-testid="base-card-select"
          checked={selected}
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelect(event.shiftKey);
          }}
          onChange={() => undefined}
        />
      ) : null}
      <a
        data-ui="item"
        className="bx-cardtitle"
        href={notePath(row.file.id)}
        data-event="base.board.open"
        onClick={linkHandler(notePath(row.file.id))}
      >
        {row.file.key && !fields.includes('file.key') ? <KeyChip text={row.file.key} /> : null}
        <span data-user-text="">{title}</span>
      </a>
      <CardFields row={row} fields={fields} properties={properties} schema={schema} base={base} />
      <div ref={anchor} className="bx-cardmenu bx-winmenu" style={style}>
        <Menu
          label={`${title} Actions`}
          icon="moreV"
          iconSize={14}
          className="icon-btn bx-cardmore"
          data-event="base.board.card-menu"
          testId="base-card-menu"
          onOpenChange={onOpenChange}
        >
          {targets.length ? (
            <>
              <p className="t-list-head bx-menuhead">Move To</p>
              {targets.map((lane) => (
                <MenuItem
                  key={lane.key === null ? '\0none' : lane.label}
                  data-event="base.board.move-to"
                  onClick={() => onMove(lane)}
                >
                  {laneTitle(lane)}
                </MenuItem>
              ))}
              <div className="menu-sep" role="separator" />
            </>
          ) : null}
          <MenuItem icon="windowNew" data-event="base.board.open-tab" onClick={onOpenInTab}>
            Open in New Tab
          </MenuItem>
        </Menu>
      </div>
    </article>
  );
}

/** A card's fields: each one's value, a Select's as its chip; empty ones left out. */
export function CardFields({
  row,
  fields,
  properties,
  schema,
  base,
}: {
  readonly row: QueryRow;
  readonly fields: readonly string[];
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly base: BaseDefinition;
}) {
  const shown = fields
    .map((id) => ({ id, value: row.values[id] ?? null }))
    .filter(({ value }) => value !== null && displayText(value) !== '');
  if (!shown.length) return null;
  return (
    <div className="bx-cardfields">
      {shown.map(({ id, value }) => {
        const name = noteProperty(id);
        const entry = name ? schema[name] : undefined;
        const label = findProperty(properties, id)?.label ?? propertyLabel(base, id);
        if (entry && isChoiceType(entry.type)) {
          const values = isList(value)
            ? value.map((each) => displayText(each))
            : [displayText(value)];
          return (
            <span key={id} className="bx-chips" aria-label={label}>
              {values.map((each, index) => (
                <OptionChip key={`${index}-${each}`} value={each} options={entry.options ?? []} />
              ))}
            </span>
          );
        }
        return (
          <span key={id} className="t-meta bx-cardfield" data-tip={label} aria-label={label}>
            <span data-user-text="">{displayText(value)}</span>
          </span>
        );
      })}
    </div>
  );
}
