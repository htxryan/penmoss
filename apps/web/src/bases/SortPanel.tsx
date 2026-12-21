/**
 * Sort… popover (PEN-269, PEN-409): the view's sorts in order, each a property and direction,
 * dragged or keyboard-reordered via `useReorder`.
 */
import {
  type BaseProperty,
  type BaseSort,
  type BaseView,
  cleanView,
  directionWords,
  findProperty,
} from '@penmoss/core/bases';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import type { RefObject } from 'react';
import { useReorder } from '../shell';
import { saveView } from './model';
import { BasePopover } from './Popover';

export function SortPanel({
  doc,
  view,
  properties,
  opener,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly view: BaseView;
  readonly properties: readonly BaseProperty[];
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const sorts = view.sort ?? [];
  const save = (next: readonly BaseSort[]) =>
    saveView(doc, cleanView({ ...view, sort: next.length ? next : undefined }));
  const ids = sorts.map((_, index) => `${index}`);
  const reorder = useReorder({
    ids,
    type: 'application/x-penmoss-base-sort',
    onMove: (moved, index) => {
      const from = Number(moved);
      const next = [...sorts];
      const [sort] = next.splice(from, 1);
      next.splice(index, 0, sort!);
      save(next);
    },
    describe: (moved, index, total) =>
      `${findProperty(properties, sorts[Number(moved)]!.property)?.label ?? 'Sort'} moved to ${index + 1} of ${total}.`,
  });
  return (
    <BasePopover
      label="Sort"
      dialog="baseSort"
      opener={opener}
      className="bx-sortpop"
      testId="base-sort"
      onClose={onClose}
    >
      <ol className="bx-sorts">
        {sorts.map((sort, index) => {
          const property = findProperty(properties, sort.property);
          const [asc, desc] = directionWords(property);
          const set = (patch: Partial<BaseSort>) =>
            save(sorts.map((each, at) => (at === index ? { ...each, ...patch } : each)));
          return (
            <li
              key={`${index}-${sort.property}`}
              className="bx-frow"
              {...reorder.rowProps(`${index}`)}
            >
              <button
                data-ui="item"
                type="button"
                className="icon-btn bx-grip"
                data-event="base.sort.move"
                aria-label={`Move ${property?.label ?? sort.property}, ${index + 1} of ${sorts.length}`}
                aria-description="Drag, or press Alt and the up or down arrow"
                data-tip="Drag to Reorder"
                {...reorder.handleProps(`${index}`)}
              >
                <Icon name="grip" size={14} />
              </button>
              <Select
                size="small"
                aria-label="Sort By"
                data-event="base.sort.property"
                value={property?.id ?? sort.property}
                onChange={(event) => set({ property: event.target.value })}
              >
                {property ? null : <option value={sort.property}>{sort.property}</option>}
                {properties.map((each) => (
                  <option key={each.id} value={each.id}>
                    {each.label}
                  </option>
                ))}
              </Select>
              <Select
                size="small"
                aria-label="Direction"
                data-event="base.sort.direction"
                value={sort.direction}
                onChange={(event) => set({ direction: event.target.value as 'ASC' | 'DESC' })}
              >
                <option value="ASC">{asc}</option>
                <option value="DESC">{desc}</option>
              </Select>
              <button
                data-ui="item"
                type="button"
                className="icon-btn"
                aria-label="Remove Sort"
                data-tip="Remove Sort"
                data-event="base.sort.remove"
                onClick={() => save(sorts.filter((_, at) => at !== index))}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          );
        })}
      </ol>
      {sorts.length === 0 ? <p className="t-help">No sort: notes show by name.</p> : null}
      <div className="bx-acts">
        <button
          data-ui="submit"
          type="button"
          className="btn quiet"
          data-event="base.sort.add"
          onClick={() => {
            const used = new Set(sorts.map((sort) => sort.property));
            const next =
              (view.order ?? []).find((id) => !used.has(id)) ??
              properties.find((each) => !used.has(each.id))?.id ??
              'file.name';
            save([...sorts, { property: next, direction: 'ASC' }]);
          }}
        >
          <Icon name="plus" size={14} />
          Add Sort
        </button>
      </div>
      {sorts.length > 1 ? (
        <p className="t-help bx-foot">Drag to change which sort comes first.</p>
      ) : null}
      <p className="sr-only" role="status">
        {reorder.said}
      </p>
    </BasePopover>
  );
}
