/**
 * A view's Options menu (PEN-269, PEN-409): one button beside New Note carrying the filter count,
 * with items showing each tool's current setting and opening its popover under the button.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type QueryResult,
  conditionCount,
  filterTree,
  findProperty,
  propertyLabel,
} from '@penmoss/core/bases';
import { Icon } from '@penmoss/ui/icons';
import { Menu, MenuItem } from '../shell';

export type Tool = 'filter' | 'sort' | 'group' | 'props' | 'results';

/** The Options button and its menu; choosing an item opens its tool. */
export function OptionsMenu({
  base,
  view,
  result,
  properties,
  onOpen,
  onShow,
}: {
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly result: QueryResult | null;
  readonly properties: readonly BaseProperty[];
  readonly onOpen: (tool: Tool) => void;
  /** The menu opened: a tool's panel open under it closes, so it never covers the menu. */
  readonly onShow: () => void;
}) {
  // The view's own conditions: the base's are in Base Settings (PEN-311 item 16).
  const count = conditionCount(filterTree(view.filters));
  const label = (id: string) => findProperty(properties, id)?.label ?? propertyLabel(base, id);
  const sorts = view.sort ?? [];
  const shown = (view.order ?? ['file.name']).length;
  const meta = (text: string) => <span className="bx-menumeta">{text}</span>;
  return (
    <Menu
      label="Options"
      icon="sliders"
      className="bx-tool"
      data-event="base.options.open"
      testId="base-options"
      onOpenChange={(open) => {
        if (open) onShow();
      }}
      face={
        <>
          <Icon name="sliders" size={14} />
          <span>Options</span>
          {count > 0 ? (
            <span className="bx-count" aria-label={`${count} filter conditions`}>
              {count}
            </span>
          ) : null}
          <Icon name="chevD" size={12} className="xs" />
        </>
      }
    >
      <MenuItem
        icon="filter"
        data-event="base.options.filter"
        hint={
          count > 0 ? (
            <span className="bx-menumeta">
              <span className="bx-count">{count}</span>
            </span>
          ) : (
            meta('None')
          )
        }
        onClick={() => onOpen('filter')}
      >
        Filter…
      </MenuItem>
      <MenuItem
        icon="sort"
        data-event="base.options.sort"
        hint={meta(sorts.length ? sorts.map((s) => label(s.property)).join(', ') : 'None')}
        onClick={() => onOpen('sort')}
      >
        Sort…
      </MenuItem>
      <MenuItem
        icon="group"
        data-event="base.options.group"
        hint={meta(view.groupBy?.property ? label(view.groupBy.property) : 'None')}
        onClick={() => onOpen('group')}
      >
        Group…
      </MenuItem>
      <div className="menu-sep" role="separator" />
      <MenuItem
        icon="columns"
        data-event="base.options.properties"
        hint={meta(`${shown} Shown`)}
        onClick={() => onOpen('props')}
      >
        Properties…
      </MenuItem>
      <MenuItem
        icon="list"
        data-event="base.options.results"
        hint={meta(view.limit ? `First ${view.limit}` : 'All')}
        onClick={() => onOpen('results')}
      >
        Results…
      </MenuItem>
      {result && result.problems.length > 0 ? (
        <p className="t-help bx-menuproblem" role="note">
          {result.problems.length === 1
            ? 'One formula or filter can’t be read.'
            : `${result.problems.length} formulas or filters can’t be read.`}
        </p>
      ) : null}
    </Menu>
  );
}
