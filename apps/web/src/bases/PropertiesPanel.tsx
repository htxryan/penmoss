/**
 * Properties… popover (PEN-269, PEN-409): chooses which properties the view shows and in what
 * order, edits display names, and adds formula columns.
 */
import {
  type BaseDefinition,
  type BaseProperty,
  type BaseView,
  type QueryResult,
  cleanView,
  findProperty,
  formulaCheck,
  parseExpression,
  propertyLabel,
  sourceName,
} from '@penmoss/core/bases';
import { setFormula, setPropertyConfig } from '@penmoss/model/base';
import { Icon } from '@penmoss/ui/icons';
import type * as Y from '@y/y';
import { useId, useState, type RefObject } from 'react';
import { InlineNameField, useReorder } from '../shell';
import { saveView } from './model';
import { BasePopover } from './Popover';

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
  return (
    <InlineNameField
      className="input bx-rename"
      label={`Display Name of ${property.label}`}
      event="base.properties.display-name"
      typed="baseProperties"
      typedField="name"
      initial={property.label}
      maxLength={80}
      allowEmpty
      onCommit={(name) => onDone(name)}
      onCancel={() => onDone(null)}
    />
  );
}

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
  const { ok, message } = formulaCheck(base, name, expression, result?.rows[0]?.file ?? null);
  const bad = !ok;
  const parsed = expression.trim() === '' ? null : parseExpression(expression);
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
