/**
 * Bulk property edit dialog opened from `BulkBar` (PEN-352, PEN-409): picks a property, action
 * (Set/Replace, Add, Remove, Clear), and value for all selected notes.
 */
import { type BaseProperty, noteProperty } from '@penmoss/core/bases';
import {
  type PropertySchema,
  type PropertyType,
  type PropertyValue,
  isChoiceType,
  propertyFromInput,
} from '@penmoss/core/properties';
import { counted } from '@penmoss/core/words';
import { Select } from '@penmoss/ui/controls/Select';
import { useMemo, useState } from 'react';
import { ConfirmDialog } from '../shell';
import { showToast } from '../toasts';
import type { BulkPropertyOp } from './selection';

export function BulkPropertyDialog({
  count,
  properties,
  schema,
  onApply,
  onCancel,
}: {
  readonly count: number;
  readonly properties: readonly BaseProperty[];
  readonly schema: PropertySchema;
  readonly onApply: (
    name: string,
    type: PropertyType,
    op: BulkPropertyOp,
    value: PropertyValue | undefined,
  ) => Promise<void>;
  readonly onCancel: () => void;
}) {
  const editable = useMemo(() => {
    const seen = new Map<string, PropertyType>();
    for (const prop of properties) {
      const bare = noteProperty(prop.id);
      if (bare) seen.set(bare, schema[bare]?.type ?? prop.type ?? 'text');
    }
    for (const [name, entry] of Object.entries(schema)) {
      if (!seen.has(name)) seen.set(name, entry.type);
    }
    return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [properties, schema]);

  const [propName, setPropName] = useState(editable[0]?.[0] ?? '');
  const [op, setOp] = useState<BulkPropertyOp>('set');
  const [textValue, setTextValue] = useState('');
  const [checkedValue, setCheckedValue] = useState(true);
  const [selectedChoices, setSelectedChoices] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);

  const propType: PropertyType =
    editable.find(([name]) => name === propName)?.[1] ?? schema[propName]?.type ?? 'text';
  const options = isChoiceType(propType) ? (schema[propName]?.options ?? []) : [];
  const listLike = propType === 'multiselect' || propType === 'list';

  const opChoices: readonly { readonly value: BulkPropertyOp; readonly label: string }[] = listLike
    ? [
        { value: 'set', label: 'Replace' },
        { value: 'add', label: 'Add' },
        { value: 'remove', label: 'Remove' },
        { value: 'clear', label: 'Clear' },
      ]
    : [
        { value: 'set', label: 'Set Value' },
        { value: 'clear', label: 'Clear' },
      ];

  const effectiveOp: BulkPropertyOp = !listLike && (op === 'add' || op === 'remove') ? 'set' : op;

  const submit = () => {
    const trimmedName = propName.trim();
    if (!trimmedName || busy) return;
    let nextValue: PropertyValue | undefined;
    if (effectiveOp !== 'clear') {
      if (propType === 'checkbox') {
        nextValue = checkedValue;
      } else if (propType === 'select') {
        const picked = selectedChoices[0] ?? textValue.trim();
        if (!picked) return;
        nextValue = picked;
      } else if (propType === 'multiselect') {
        const extra = textValue
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const merged = [...new Set([...selectedChoices, ...extra])];
        if (merged.length === 0) return;
        nextValue = merged;
      } else {
        const parsed = propertyFromInput(propType === 'other' ? 'text' : propType, textValue);
        if (parsed === undefined) return;
        nextValue = parsed;
      }
    }
    setBusy(true);
    void onApply(trimmedName, propType, effectiveOp, nextValue).catch((error: unknown) => {
      setBusy(false);
      showToast({
        text: `Couldn’t update ${trimmedName}: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'error',
      });
    });
  };

  return (
    <ConfirmDialog
      title={`Set Property on ${counted(count, 'Note')}`}
      testId="base-bulk-property-dialog"
      dialog="baseBulkProperty"
      onCancel={onCancel}
      onSubmit={submit}
    >
      <div className="bx-bulkprop">
        <label className="bx-bulkfield">
          <span className="t-row-label">Property</span>
          {editable.length > 0 ? (
            <Select
              aria-label="Property"
              data-event="base.bulk.property-pick"
              data-testid="base-bulk-property-name"
              value={propName}
              onChange={(event) => {
                setPropName(event.target.value);
                setSelectedChoices([]);
                setTextValue('');
              }}
            >
              {editable.map(([name]) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          ) : (
            <input
              className="input"
              aria-label="Property"
              data-event="base.bulk.property-pick"
              data-testid="base-bulk-property-name"
              placeholder="Property name"
              value={propName}
              onChange={(event) => setPropName(event.target.value)}
            />
          )}
        </label>
        <label className="bx-bulkfield">
          <span className="t-row-label">Action</span>
          <Select
            aria-label="Action"
            data-event="base.bulk.property-op"
            data-testid="base-bulk-property-op"
            value={effectiveOp}
            onChange={(event) => setOp(event.target.value as BulkPropertyOp)}
          >
            {opChoices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </Select>
        </label>
        {effectiveOp !== 'clear' ? (
          <div className="bx-bulkfield">
            <span className="t-row-label">Value</span>
            {propType === 'checkbox' ? (
              <label className="bx-bulkcheck">
                <input
                  type="checkbox"
                  data-event="base.bulk.property-value"
                  checked={checkedValue}
                  onChange={(event) => setCheckedValue(event.target.checked)}
                />
                <span>{checkedValue ? 'Checked' : 'Unchecked'}</span>
              </label>
            ) : isChoiceType(propType) && options.length > 0 ? (
              <div className="bx-bulkchoices" data-testid="base-bulk-choices">
                {options.map((option) => {
                  const picked = selectedChoices.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={picked ? 'btn primary' : 'btn'}
                      aria-pressed={picked}
                      data-ui="option"
                      data-event="base.bulk.property-choice"
                      data-option={option.value}
                      onClick={() => {
                        if (propType === 'select') setSelectedChoices([option.value]);
                        else
                          setSelectedChoices((prev) =>
                            prev.includes(option.value)
                              ? prev.filter((each) => each !== option.value)
                              : [...prev, option.value],
                          );
                      }}
                    >
                      {option.value}
                    </button>
                  );
                })}
              </div>
            ) : (
              <input
                className="input"
                aria-label="Value"
                data-event="base.bulk.property-value"
                data-testid="base-bulk-property-value"
                type={
                  propType === 'number'
                    ? 'number'
                    : propType === 'date'
                      ? 'date'
                      : propType === 'datetime'
                        ? 'datetime-local'
                        : 'text'
                }
                placeholder={
                  propType === 'list' || propType === 'multiselect'
                    ? 'Comma-separated values'
                    : 'Value'
                }
                value={textValue}
                onChange={(event) => setTextValue(event.target.value)}
              />
            )}
          </div>
        ) : null}
      </div>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="base.bulk.property-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          disabled={busy || !propName.trim()}
          data-ui="submit"
          data-event="base.bulk.property-apply"
          data-testid="base-bulk-property-apply"
        >
          Apply
        </button>
      </div>
    </ConfirmDialog>
  );
}
