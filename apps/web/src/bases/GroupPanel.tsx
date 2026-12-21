/**
 * Group… popover (PEN-269, PEN-409): picks one property to group by and the groups' order.
 */
import {
  type BaseProperty,
  type BaseView,
  cleanView,
  directionWords,
  findProperty,
} from '@penmoss/core/bases';
import { Select } from '@penmoss/ui/controls/Select';
import type * as Y from '@y/y';
import { useId, type RefObject } from 'react';
import { saveView } from './model';
import { BasePopover, PopRow } from './Popover';

export function GroupPanel({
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
  const id = useId();
  const by = view.groupBy;
  const property = by ? findProperty(properties, by.property) : undefined;
  const [asc, desc] = directionWords(property);
  return (
    <BasePopover
      label="Group"
      dialog="baseGroup"
      opener={opener}
      className="bx-grouppop"
      testId="base-group"
      onClose={onClose}
    >
      <div className="settings-group">
        <PopRow label="Group By" labelFor={`${id}-by`}>
          <Select
            id={`${id}-by`}
            size="small"
            data-event="base.group.property"
            value={by ? (property?.id ?? by.property) : ''}
            onChange={(event) => {
              const next = event.target.value;
              saveView(
                doc,
                cleanView({
                  ...view,
                  groupBy: next ? { property: next, direction: by?.direction ?? 'ASC' } : undefined,
                  groupOrder: undefined,
                }),
              );
            }}
          >
            <option value="">None</option>
            {by && !property ? <option value={by.property}>{by.property}</option> : null}
            {properties.map((each) => (
              <option key={each.id} value={each.id}>
                {each.label}
              </option>
            ))}
          </Select>
        </PopRow>
        {by ? (
          <PopRow
            label="Order"
            labelFor={`${id}-dir`}
            help={property?.type === 'select' ? 'A Select follows its options’ order.' : undefined}
          >
            <Select
              id={`${id}-dir`}
              size="small"
              data-event="base.group.direction"
              value={by.direction}
              onChange={(event) =>
                saveView(
                  doc,
                  cleanView({
                    ...view,
                    groupBy: { ...by, direction: event.target.value as 'ASC' | 'DESC' },
                  }),
                )
              }
            >
              <option value="ASC">{asc}</option>
              <option value="DESC">{desc}</option>
            </Select>
          </PopRow>
        ) : null}
      </div>
    </BasePopover>
  );
}
