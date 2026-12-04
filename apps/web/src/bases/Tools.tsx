/**
 * A view's tools (PEN-269): one Options button beside New Note, carrying the filter's count, its
 * items each showing their current setting and opening their popover under the button: Filter…
 * (the nested builder, All Views and This View, Edit as Formula), Sort… (several, dragged in
 * order), Group…, Properties… (show, order, display names, Add Formula…) and Results… (the
 * limit, Copy as Table, Export CSV…).
 */
import {
  type BaseDefinition,
  type BaseSort,
  type BaseView,
  type FilterGroup,
  type QueryResult,
  conditionCount,
  evaluateText,
  filterTree,
  itemFromExpression,
  parseExpression,
  propertyLabel,
  toText,
  treeExpression,
  typeOf,
  TYPE_WORDS,
} from '@penmoss/core/bases';
import { setFormula, setPropertyConfig } from '@penmoss/model/base';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useId, useRef, useState, type RefObject } from 'react';
import { Menu, MenuItem } from '../shell/Menu';
import { useReorder } from '../shell/reorder';
import { Segmented } from '../shell/Segmented';
import { showToast } from '../toasts/toasts';
import { GroupEditor } from './FilterBuilder';
import {
  type BaseProperty,
  type BuilderContext,
  type FilterScope,
  cleanView,
  directionWords,
  findProperty,
  saveTree,
  saveView,
  sourceName,
  treeOf,
} from './model';
import { BasePopover, PopRow } from './Popover';
import { csvOf, tableText } from './export';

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
  const count = conditionCount(filterTree(base.filters)) + conditionCount(filterTree(view.filters));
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

/** Filter…: the base's filter (All Views) or the view's (This View) as a tree of groups. */
export function FilterPanel({
  doc,
  base,
  view,
  context,
  result,
  total,
  opener,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly context: BuilderContext;
  readonly result: QueryResult | null;
  /** How many notes the base could show at all. */
  readonly total: number;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const [scope, setScope] = useState<FilterScope>(view.filters ? 'view' : 'all');
  const [formula, setFormula] = useState<string | null>(null);
  const tree = treeOf(base, view, scope);
  const save = (next: FilterGroup) => saveTree(doc, view, scope, next);
  return (
    <BasePopover
      label="Filter"
      dialog="baseFilter"
      opener={opener}
      className="bx-wide"
      testId="base-filter"
      title={null}
      onClose={onClose}
    >
      <Segmented<FilterScope>
        name={`${id}-scope`}
        label="Filter Applies To"
        value={scope}
        event="base.filter.scope"
        options={[
          { value: 'all', label: 'All Views' },
          { value: 'view', label: view.name },
        ]}
        onChange={(next) => {
          setScope(next);
          setFormula(null);
        }}
      />
      {scope === 'view' ? (
        <p className="t-help bx-scopehelp">Joined to All Views’ filter with And.</p>
      ) : null}
      <GroupEditor group={tree} context={context} onChange={save} />
      <div className="bx-split">
        <button
          data-ui="submit"
          type="button"
          className="btn quiet"
          aria-pressed={formula !== null}
          data-event="base.filter.edit-formula"
          onClick={() => setFormula(formula === null ? treeExpression(tree) : null)}
        >
          <Icon name="code" size={14} />
          Edit as Formula
        </button>
        <span className="t-meta" data-testid="base-filter-count">
          {result ? `${result.total} of ${total} notes match` : ''}
        </span>
      </div>
      {formula !== null ? (
        <FormulaEditor
          text={formula}
          onChange={setFormula}
          onApply={() => {
            const text = formula.trim();
            save(
              text === '' || text === 'true'
                ? { kind: 'group', mode: 'all', items: [] }
                : { kind: 'group', mode: 'all', items: [itemFromExpression(text)] },
            );
            setFormula(null);
          }}
        />
      ) : null}
    </BasePopover>
  );
}

function FormulaEditor({
  text,
  onChange,
  onApply,
}: {
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly onApply: () => void;
}) {
  const parsed = text.trim() === '' ? null : parseExpression(text);
  return (
    <div className="bx-fedit">
      <textarea
        className="input bx-mono bx-exprinput"
        aria-label="Filter as a Formula"
        data-event="base.filter.formula-text"
        data-typed="baseFilter"
        data-typed-field="other"
        spellCheck={false}
        rows={3}
        value={text}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className={parsed && !parsed.ok ? 't-help bx-err' : 't-help'} role="status">
        {parsed && !parsed.ok
          ? `Can’t read this formula: ${parsed.error.message}`
          : 'One expression for the whole filter. Apply turns it back into conditions where it can.'}
      </span>
      <div className="bx-equal">
        <button
          data-ui="submit"
          type="button"
          className="btn primary"
          data-event="base.filter.formula-apply"
          disabled={parsed !== null && !parsed.ok}
          onClick={onApply}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

/** Sort…: the view's sorts in order, each a property and a direction, dragged to reorder. */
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

/** Group…: one property to group by, and the groups' order. */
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

/** Properties…: which properties the view shows and in what order, their names, formulas. */
export function PropertiesPanel({
  doc,
  base,
  view,
  properties,
  result,
  opener,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly base: BaseDefinition;
  readonly view: BaseView;
  readonly properties: readonly BaseProperty[];
  readonly result: QueryResult | null;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const order = view.order?.length ? view.order : ['file.name'];
  const shownIds = order.map((each) => findProperty(properties, each)?.id ?? each);
  const rest = properties.filter((each) => !shownIds.includes(each.id));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const saveOrder = (next: readonly string[]) =>
    saveView(doc, cleanView({ ...view, order: next.length ? [...next] : ['file.name'] }));
  const reorder = useReorder({
    ids: shownIds,
    type: 'application/x-penmoss-base-property',
    onMove: (moved, index) => {
      const next = shownIds.filter((each) => each !== moved);
      next.splice(index, 0, moved);
      saveOrder(next);
    },
    describe: (moved, index, total) =>
      `${findProperty(properties, moved)?.label ?? moved} moved to ${index + 1} of ${total}.`,
  });
  const row = (property: BaseProperty, shown: boolean, index: number) => (
    <li
      key={property.id}
      className="bx-prow"
      data-testid="base-property"
      data-property={property.id}
      {...(shown ? reorder.rowProps(property.id) : {})}
    >
      {shown ? (
        <button
          data-ui="item"
          type="button"
          className="icon-btn bx-grip"
          data-event="base.properties.move"
          aria-label={`Move ${property.label}, ${index + 1} of ${shownIds.length}`}
          aria-description="Drag, or press Alt and the up or down arrow"
          data-tip="Drag to Reorder"
          {...reorder.handleProps(property.id)}
        >
          <Icon name="grip" size={14} />
        </button>
      ) : (
        <span className="bx-gripspace" aria-hidden="true" />
      )}
      {renaming === property.id ? (
        <DisplayNameField
          property={property}
          onDone={(name) => {
            setRenaming(null);
            if (name === null) return;
            const config = { ...base.properties[property.id] };
            if (name === '') delete config['displayName'];
            else config['displayName'] = name;
            setPropertyConfig(doc, property.id, config);
          }}
        />
      ) : (
        <label>
          <input
            type="checkbox"
            data-event="base.properties.show"
            checked={shown}
            // The name column stays: a row needs the note it opens.
            disabled={shown && property.id === 'file.name'}
            onChange={() =>
              saveOrder(
                shown
                  ? shownIds.filter((each) => each !== property.id)
                  : [...shownIds, property.id],
              )
            }
          />
          <span data-user-text="">{property.label}</span>
        </label>
      )}
      <span className="t-meta">{sourceName(property)}</span>
      {renaming === property.id ? null : (
        <button
          data-ui="item"
          type="button"
          className="icon-btn bx-rowbtn"
          aria-label={`Rename ${property.label}`}
          data-tip="Display Name"
          data-event="base.properties.rename"
          onClick={() => setRenaming(property.id)}
        >
          <Icon name="pencil" size={14} />
        </button>
      )}
    </li>
  );
  return (
    <BasePopover
      label="Properties"
      dialog="baseProperties"
      opener={opener}
      className="bx-proppop"
      testId="base-properties"
      onClose={onClose}
    >
      <ul className="bx-plist" aria-label="Shown">
        {shownIds.map((id, index) => {
          const property = findProperty(properties, id) ?? {
            id,
            label: propertyLabel(base, id),
            source: 'note' as const,
          };
          return row(property, true, index);
        })}
      </ul>
      {rest.length > 0 ? (
        <>
          <p className="t-list-head bx-plisthead">Not Shown</p>
          <ul className="bx-plist" aria-label="Not Shown">
            {rest.map((property, index) => row(property, false, index))}
          </ul>
        </>
      ) : null}
      {adding ? (
        <FormulaForm
          base={base}
          result={result}
          onCancel={() => setAdding(false)}
          onSave={(name, expression) => {
            setFormula(doc, name, expression);
            saveOrder([...shownIds, `formula.${name}`]);
            setAdding(false);
          }}
        />
      ) : (
        <div className="bx-split">
          <button
            data-ui="submit"
            type="button"
            className="btn"
            data-event="base.properties.add-formula"
            onClick={() => setAdding(true)}
          >
            <Icon name="plus" size={14} />
            Add Formula…
          </button>
          <span className="t-help">Shown in this view</span>
        </div>
      )}
      <p className="sr-only" role="status">
        {reorder.said}
      </p>
    </BasePopover>
  );
}

function DisplayNameField({
  property,
  onDone,
}: {
  readonly property: BaseProperty;
  /** The new name ('' puts back the one made from its id), or null to keep it. */
  readonly onDone: (name: string | null) => void;
}) {
  const [name, setName] = useState(property.label);
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return (
    <input
      className="input bx-rename"
      aria-label={`Display Name of ${property.label}`}
      data-event="base.properties.display-name"
      data-typed="baseProperties"
      data-typed-field="name"
      autoFocus
      maxLength={80}
      value={name}
      onChange={(event) => setName(event.target.value)}
      onBlur={() => finish(name.trim())}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          finish(name.trim());
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        }
      }}
    />
  );
}

const FORMULA_NAME = /^[A-Za-z_][\w]*$/;

/** Add Formula…: a name and an expression, checked as it is typed, tried on the first row. */
function FormulaForm({
  base,
  result,
  onCancel,
  onSave,
}: {
  readonly base: BaseDefinition;
  readonly result: QueryResult | null;
  readonly onCancel: () => void;
  readonly onSave: (name: string, expression: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [expression, setExpression] = useState('');
  const trimmed = name.trim();
  const parsed = expression.trim() === '' ? null : parseExpression(expression);
  const sample = result?.rows[0];
  let message: string;
  let bad = true;
  if (trimmed === '') message = 'Give the formula a name, such as age.';
  else if (!FORMULA_NAME.test(trimmed))
    message = 'Use letters, digits and _ in a formula’s name, starting with a letter.';
  else if (Object.hasOwn(base.formulas, trimmed))
    message = `This base already has a formula called “${trimmed}”.`;
  else if (parsed === null) message = 'Write a formula, such as file.ctime.relative().';
  else if (!parsed.ok) message = `Can’t read this formula: ${parsed.error.message}`;
  else {
    bad = false;
    if (sample) {
      const tried = evaluateText(expression, {
        file: sample.file,
        formulas: base.formulas,
        this: null,
      });
      message = tried.ok
        ? `${capital(TYPE_WORDS[typeOf(tried.value)])}. On ${sample.file.name.replace(/\.md$/i, '')}: “${toText(tried.value)}”.`
        : `On ${sample.file.name.replace(/\.md$/i, '')}: ${tried.error.message}`;
    } else message = 'Reads as a formula.';
  }
  return (
    <div className="bx-fedit" data-testid="base-formula-form">
      <label className="t-row-label" htmlFor={`${id}-name`}>
        Name
      </label>
      <input
        id={`${id}-name`}
        className="input"
        data-event="base.formula.name"
        data-typed="baseProperties"
        data-typed-field="name"
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
      />
      <label className="t-row-label" htmlFor={`${id}-expr`}>
        Formula
      </label>
      <input
        id={`${id}-expr`}
        className="input bx-mono"
        data-event="base.formula.expression"
        data-typed="baseProperties"
        data-typed-field="other"
        spellCheck={false}
        value={expression}
        onChange={(event) => setExpression(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !bad) {
            event.preventDefault();
            onSave(trimmed, expression.trim());
          }
        }}
      />
      <span className={bad && parsed && !parsed.ok ? 't-help bx-err' : 't-help'} role="status">
        {message}
      </span>
      <div className="bx-equal">
        <button
          data-ui="dismiss"
          type="button"
          className="btn"
          data-event="base.formula.cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          data-ui="submit"
          type="button"
          className="btn primary"
          data-event="base.formula.save"
          disabled={bad}
          onClick={() => onSave(trimmed, expression.trim())}
        >
          Add Formula
        </button>
      </div>
    </div>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const LIMITS = [10, 25, 50, 100, 250, 500];

/** Results…: how many notes the view shows at most, and the rows copied or exported. */
export function ResultsPanel({
  doc,
  title,
  view,
  result,
  titleOf,
  opener,
  onClose,
}: {
  readonly doc: Y.Doc;
  readonly title: string;
  readonly view: BaseView;
  readonly result: QueryResult | null;
  readonly titleOf: (id: string) => string;
  readonly opener: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const limits = view.limit && !LIMITS.includes(view.limit) ? [view.limit, ...LIMITS] : LIMITS;
  return (
    <BasePopover
      label="Results"
      dialog="baseResults"
      opener={opener}
      className="bx-resultspop"
      testId="base-results"
      onClose={onClose}
    >
      <div className="settings-group">
        <PopRow label="Show at Most" labelFor={`${id}-limit`}>
          <Select
            id={`${id}-limit`}
            size="small"
            data-event="base.results.limit"
            value={view.limit ? String(view.limit) : 'all'}
            onChange={(event) => {
              const value = event.target.value;
              saveView(
                doc,
                cleanView({ ...view, limit: value === 'all' ? undefined : Number(value) }),
              );
            }}
          >
            <option value="all">All Notes</option>
            {limits.map((limit) => (
              <option key={limit} value={String(limit)}>
                {limit} Notes
              </option>
            ))}
          </Select>
        </PopRow>
      </div>
      <div className="bx-equal bx-results-acts">
        <button
          data-ui="submit"
          type="button"
          className="btn"
          data-event="base.results.copy"
          disabled={!result}
          onClick={() => {
            if (!result) return;
            void navigator.clipboard.writeText(tableText(result, titleOf)).then(
              () => showToast({ text: 'Copied as a table', tone: 'done', testId: 'copy-status' }),
              () =>
                showToast({
                  text: 'Couldn’t copy the table',
                  tone: 'error',
                  testId: 'copy-status',
                }),
            );
          }}
        >
          <Icon name="copy" size={14} />
          Copy as Table
        </button>
        <button
          data-ui="submit"
          type="button"
          className="btn"
          data-event="base.results.export"
          disabled={!result}
          onClick={() => {
            if (!result) return;
            const blob = new Blob([csvOf(result, titleOf)], { type: 'text/csv;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `${(title || 'Base').replace(/[\\/:*?"<>|]/g, ' ')} – ${view.name}.csv`;
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          <Icon name="attach" size={14} />
          Export CSV…
        </button>
      </div>
    </BasePopover>
  );
}
