/**
 * The filter builder (PEN-269, B8): a group's rule (All, Any or None of the Following Are True),
 * its conditions and groups. A condition is a property, an operator suited to its type and a
 * value; an expression the builder can't show stays a formula row, edited as written. The
 * Filter popover shows a whole tree; a column's filter shows its conditions alone.
 */
import {
  type ConditionKind,
  type ConditionOp,
  type ConditionValue,
  type FilterCondition,
  type FilterGroup,
  type FilterItem,
  type FilterMode,
  CONDITION_OP_NAMES,
  CONDITION_OPS,
  emptyValueFor,
  findProperty,
  newCondition,
  noteProperty,
  opTakesValue,
  parseExpression,
} from '@penmoss/core/bases';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useState } from 'react';
import { type BuilderContext, kindOf } from './model';

const MODES: readonly { value: FilterMode; label: string }[] = [
  { value: 'all', label: 'All of the Following Are True' },
  { value: 'any', label: 'Any of the Following Are True' },
  { value: 'none', label: 'None of the Following Are True' },
];

/** One condition's operator and value (and its property, unless the column fixes it). */
export function ConditionRow({
  condition,
  context,
  fixedProperty = false,
  typed = 'baseFilter',
  onChange,
  onRemove,
}: {
  readonly condition: FilterCondition;
  readonly context: BuilderContext;
  readonly fixedProperty?: boolean;
  /** The dialog its typed lengths are recorded under. */
  readonly typed?: string;
  readonly onChange: (next: FilterCondition) => void;
  readonly onRemove: () => void;
}) {
  const kind = kindOf(context, condition.property);
  const ops = CONDITION_OPS[kind].includes(condition.op)
    ? CONDITION_OPS[kind]
    : [condition.op, ...CONDITION_OPS[kind]];
  const known = findProperty(context.properties, condition.property);
  return (
    <div className="bx-frow" data-testid="filter-condition">
      {fixedProperty ? null : (
        <Select
          size="small"
          aria-label="Property"
          data-event="base.filter.property"
          value={known?.id ?? condition.property}
          onChange={(event) => {
            const property = event.target.value;
            onChange(newCondition(property, kindOf(context, property)));
          }}
        >
          {known ? null : <option value={condition.property}>{condition.property}</option>}
          {context.properties.map((property) => (
            <option key={property.id} value={property.id}>
              {property.label}
            </option>
          ))}
        </Select>
      )}
      <Select
        size="small"
        aria-label="Operator"
        data-event="base.filter.operator"
        value={condition.op}
        onChange={(event) => {
          const op = event.target.value as ConditionOp;
          const keep =
            opTakesValue(op) &&
            opTakesValue(condition.op) &&
            Array.isArray(condition.value) === Array.isArray(emptyValueFor(op));
          onChange({ ...condition, op, value: keep ? condition.value : emptyValueFor(op) });
        }}
      >
        {ops.map((op) => (
          <option key={op} value={op}>
            {CONDITION_OP_NAMES[op]}
          </option>
        ))}
      </Select>
      {opTakesValue(condition.op) ? (
        <ValueControl
          typed={typed}
          condition={condition}
          kind={kind}
          context={context}
          onChange={(value) => onChange({ ...condition, value })}
        />
      ) : null}
      <button
        data-ui="item"
        type="button"
        className="icon-btn"
        aria-label="Remove Condition"
        data-tip="Remove Condition"
        data-event="base.filter.remove-condition"
        onClick={onRemove}
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

const textOf = (value: ConditionValue) =>
  Array.isArray(value) ? value.join(', ') : value === null ? '' : String(value);

function ValueControl({
  typed,
  condition,
  kind,
  context,
  onChange,
}: {
  readonly typed: string;
  readonly condition: FilterCondition;
  readonly kind: ConditionKind;
  readonly context: BuilderContext;
  readonly onChange: (value: ConditionValue) => void;
}) {
  const { value } = condition;
  const name = noteProperty(condition.property);
  const options = name ? (context.schema[name]?.options ?? []).map((option) => option.value) : [];
  if (kind === 'folder' || (kind === 'select' && options.length > 0)) {
    const choices = kind === 'folder' ? context.folders : options;
    const current = textOf(value);
    return (
      <Select
        size="small"
        aria-label="Value"
        data-event="base.filter.value"
        value={current}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Choose…</option>
        {current !== '' && !choices.includes(current) ? (
          <option value={current}>{current}</option>
        ) : null}
        {choices.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </Select>
    );
  }
  return <TextValue typed={typed} kind={kind} value={value} onChange={onChange} />;
}

/**
 * A typed value, kept as typed while the field has focus (a list's trailing comma, a number's
 * trailing point), and saved as its value on every change.
 */
function TextValue({
  typed,
  kind,
  value,
  onChange,
}: {
  readonly typed: string;
  readonly kind: ConditionKind;
  readonly value: ConditionValue;
  readonly onChange: (value: ConditionValue) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const list = Array.isArray(value);
  return (
    <input
      className="input"
      aria-label="Value"
      data-event="base.filter.value"
      data-typed={typed}
      data-typed-field="other"
      type={kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text'}
      step={kind === 'number' ? 'any' : undefined}
      placeholder={list ? 'Such as Fiction, Climate' : undefined}
      value={draft ?? textOf(value)}
      onBlur={() => setDraft(null)}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        if (list) {
          onChange(
            text
              .split(',')
              .map((each) => each.trim())
              .filter(Boolean),
          );
        } else if (kind === 'number' && text.trim() !== '' && Number.isFinite(Number(text))) {
          onChange(Number(text));
        } else onChange(text);
      }}
    />
  );
}

/** A formula row: an expression the builder can't show, edited as written. */
function FormulaRow({
  typed,
  text,
  onChange,
  onRemove,
}: {
  readonly typed: string;
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly onRemove: () => void;
}) {
  // Saved when it loses focus or on Enter: a formula that becomes a condition as it is typed
  // turns into one then, not under the caret.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? text;
  const parsed = parseExpression(shown);
  const commit = () => {
    if (draft !== null && draft !== text) onChange(draft);
    setDraft(null);
  };
  return (
    <div className="bx-fformula">
      <div className="bx-frow">
        <input
          className="input bx-mono"
          aria-label="Formula"
          data-event="base.filter.formula"
          data-typed={typed}
          data-typed-field="other"
          spellCheck={false}
          value={shown}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            }
          }}
        />
        <button
          data-ui="item"
          type="button"
          className="icon-btn"
          aria-label="Remove Formula"
          data-tip="Remove Formula"
          data-event="base.filter.remove-condition"
          onClick={onRemove}
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      {parsed.ok ? null : (
        <span className="t-help bx-err" role="alert">
          Can’t read this formula: {parsed.error.message}
        </span>
      )}
    </div>
  );
}

/** A group: its rule, its items, and Add Condition and Add Group. */
export function GroupEditor({
  group,
  context,
  depth = 0,
  onChange,
  onRemove,
}: {
  readonly group: FilterGroup;
  readonly context: BuilderContext;
  readonly depth?: number;
  readonly onChange: (next: FilterGroup) => void;
  /** Absent for the top group, which can't be removed. */
  readonly onRemove?: () => void;
}) {
  const setItem = (index: number, item: FilterItem | null) =>
    onChange({
      ...group,
      items:
        item === null
          ? group.items.filter((_, at) => at !== index)
          : group.items.map((each, at) => (at === index ? item : each)),
    });
  const first = context.properties.find((property) => property.source === 'note');
  const start = first?.id ?? 'file.name';
  return (
    <div className="bx-fgroup" data-testid="filter-group" data-depth={depth}>
      <div className="bx-frow">
        <Select
          size="small"
          aria-label="Group Rule"
          data-event="base.filter.mode"
          value={group.mode}
          onChange={(event) => onChange({ ...group, mode: event.target.value as FilterMode })}
        >
          {MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>
              {mode.label}
            </option>
          ))}
        </Select>
        {onRemove ? (
          <button
            data-ui="item"
            type="button"
            className="icon-btn"
            aria-label="Remove Group"
            data-tip="Remove Group"
            data-event="base.filter.remove-group"
            onClick={onRemove}
          >
            <Icon name="close" size={14} />
          </button>
        ) : null}
      </div>
      {group.items.map((item, index) =>
        item.kind === 'group' ? (
          <GroupEditor
            key={index}
            group={item}
            context={context}
            depth={depth + 1}
            onChange={(next) => setItem(index, next)}
            onRemove={() => setItem(index, null)}
          />
        ) : item.kind === 'formula' ? (
          <FormulaRow
            key={index}
            typed="baseFilter"
            text={item.text}
            onChange={(text) => setItem(index, { kind: 'formula', text })}
            onRemove={() => setItem(index, null)}
          />
        ) : (
          <ConditionRow
            key={index}
            condition={item}
            context={context}
            onChange={(next) => setItem(index, next)}
            onRemove={() => setItem(index, null)}
          />
        ),
      )}
      {depth === 0 && group.items.length === 0 ? (
        <p className="t-help bx-fempty">No conditions: every note in the base shows.</p>
      ) : null}
      <div className="bx-acts">
        <button
          data-ui="submit"
          type="button"
          className="btn quiet"
          data-event="base.filter.add-condition"
          onClick={() =>
            onChange({
              ...group,
              items: [...group.items, newCondition(start, kindOf(context, start))],
            })
          }
        >
          <Icon name="plus" size={14} />
          Add Condition
        </button>
        {depth < 2 ? (
          <button
            data-ui="submit"
            type="button"
            className="btn quiet"
            data-event="base.filter.add-group"
            onClick={() =>
              onChange({
                ...group,
                items: [
                  ...group.items,
                  {
                    kind: 'group',
                    mode: 'all',
                    items: [newCondition(start, kindOf(context, start))],
                  },
                ],
              })
            }
          >
            <Icon name="plus" size={14} />
            Add Group
          </button>
        ) : null}
      </div>
    </div>
  );
}
