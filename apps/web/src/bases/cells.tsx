/**
 * A Table's cells (PEN-269): a note property edited in place with the control for its type
 * (text, number and dates in a field, a checkbox, a list, a Select's or Multi-select's chips with
 * the option picker), and everything else (a file fact, a formula) shown as text. An edit opens
 * only that note and sets that one property.
 */
import { type Value, displayText, isList, typeOf } from '@penmoss/core/bases';
import {
  type PropertyOption,
  type PropertyType,
  type PropertyValue,
  optionValuesOf,
} from '@penmoss/core/properties';
import { Icon } from '@penmoss/ui/icons';
import { useRef, useState, type KeyboardEvent } from 'react';
import { OptionChip, OptionPicker, valueTyped } from '../properties';

/** Gives focus back to the cell an editor sits in (the keyboard grid's place). */
function backToCell(element: Element | null): void {
  element?.closest<HTMLElement>('[role="gridcell"]')?.focus();
}

/** The cell after this one (or before it), going on to the row below (or above) at a row's end. */
function cellBeside(cell: HTMLElement | null, back: boolean): HTMLElement | null {
  const grid = cell?.closest('[role="grid"]');
  if (!cell || !grid) return null;
  const cells = [...grid.querySelectorAll<HTMLElement>('[role="gridcell"][data-r]')];
  return cells[cells.indexOf(cell) + (back ? -1 : 1)] ?? null;
}

/** A cell shown as text: a formula's or a file fact's, an error marked. */
export function TextCell({ value, error }: { readonly value: Value; readonly error?: string }) {
  if (error) {
    return (
      <span className="bx-cellerr" data-tip={error} aria-label={`Error: ${error}`}>
        <Icon name="warning" size={14} />
      </span>
    );
  }
  if (isList(value) && value.every((each) => typeOf(each) === 'string')) {
    return (
      <span className="bx-chips">
        {(value as readonly string[]).map((each, index) => (
          <span key={`${index}-${each}`} className="bx-listchip" data-user-text="">
            {each}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span className="bx-celltext" data-user-text="">
      {displayText(value)}
    </span>
  );
}

const rawText = (value: PropertyValue | undefined): string => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map((each) => String(each)).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/**
 * A field typed into in place: a button showing the value until it is clicked (or Enter on its
 * cell), then a field that saves on Enter, Tab (which goes on to the next cell) or when it loses
 * focus; Escape puts it back.
 */
function FieldCell({
  label,
  type,
  value,
  shown,
  onSave,
}: {
  readonly label: string;
  readonly type: 'text' | 'number' | 'date' | 'datetime' | 'list';
  readonly value: PropertyValue | undefined;
  readonly shown: Value;
  readonly onSave: (value: PropertyValue) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Leaving the field by a key blurs it as well: saved once.
  const editing = useRef(false);
  const original = rawText(value);
  const commit = () => {
    if (draft === null || !editing.current) return;
    editing.current = false;
    const text = draft;
    setDraft(null);
    const next = valueTyped(type, text, input.current);
    if (text.trim() === original.trim()) return;
    if (next !== undefined) onSave(next);
  };
  if (draft === null) {
    return (
      <button
        data-ui="item"
        type="button"
        className={type === 'number' ? 'bx-cellbtn bx-num' : 'bx-cellbtn'}
        aria-label={`${label}: ${rawText(value) || 'Empty'}`}
        data-event="base.cell.edit"
        tabIndex={-1}
        onClick={() => {
          editing.current = true;
          setDraft(original);
        }}
      >
        {type === 'list' ? <TextCell value={shown} /> : displayText(shown)}
      </button>
    );
  }
  const local = type === 'datetime' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(original);
  return (
    <input
      ref={input}
      className={type === 'number' ? 'input bx-cellinput bx-num' : 'input bx-cellinput'}
      aria-label={label}
      data-event="base.cell.field"
      autoFocus
      type={
        type === 'number'
          ? 'number'
          : type === 'date'
            ? 'date'
            : local || (original === '' && type === 'datetime')
              ? 'datetime-local'
              : 'text'
      }
      step={type === 'number' ? 'any' : undefined}
      placeholder={type === 'list' ? 'Such as one, two' : undefined}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
          backToCell(event.currentTarget);
        } else if (event.key === 'Tab') {
          const cell = event.currentTarget.closest<HTMLElement>('[role="gridcell"]');
          const next = cellBeside(cell, event.shiftKey);
          commit();
          if (!next) return;
          event.preventDefault();
          next.focus();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          const cell = event.currentTarget;
          editing.current = false;
          setDraft(null);
          backToCell(cell);
        }
      }}
    />
  );
}

/** A note property's cell, with the control for its type. */
export function PropertyCell({
  name,
  label,
  type,
  value,
  shown,
  options,
  onSave,
  onCreateOption,
  onEditOptions,
}: {
  readonly name: string;
  /** The cell's accessible name: the column and the note (“Status of Dune”). */
  readonly label: string;
  readonly type: PropertyType;
  /** The note's value as written. */
  readonly value: PropertyValue | undefined;
  /** The value as the engine read it. */
  readonly shown: Value;
  readonly options: readonly PropertyOption[];
  readonly onSave: (value: PropertyValue) => void;
  readonly onCreateOption: (value: string) => void;
  readonly onEditOptions: () => void;
}) {
  if (type === 'checkbox') {
    return (
      <input
        type="checkbox"
        className="bx-cellcheck"
        aria-label={label}
        data-event="base.cell.check"
        tabIndex={-1}
        checked={value === true}
        onChange={(event) => onSave(event.target.checked)}
      />
    );
  }
  if (type === 'select' || type === 'multiselect') {
    const multiple = type === 'multiselect';
    const chosen = value === undefined ? [] : optionValuesOf(value);
    return (
      <OptionPicker
        name={name}
        multiple={multiple}
        options={options}
        selected={chosen}
        buttonLabel={`${label}: ${chosen.length ? chosen.join(', ') : 'Empty'}`}
        className="bx-cellbtn bx-choice"
        data-event="base.cell.choose"
        face={
          chosen.length > 0 ? (
            <span className="opt-chips">
              {chosen.map((each) => (
                <OptionChip key={each} value={each} options={options} />
              ))}
            </span>
          ) : null
        }
        onPick={(picked) => {
          if (!multiple) onSave(picked);
          else
            onSave(
              chosen.includes(picked)
                ? chosen.filter((each) => each !== picked)
                : [...chosen, picked],
            );
        }}
        onCreate={(text) => {
          onCreateOption(text);
          onSave(multiple ? [...chosen.filter((each) => each !== text), text] : text);
        }}
        onClear={() => onSave(multiple ? [] : null)}
        onEditOptions={onEditOptions}
      />
    );
  }
  if (type === 'other') {
    return <TextCell value={shown} />;
  }
  return (
    <FieldCell
      key={rawText(value)}
      label={label}
      type={type}
      value={value}
      shown={shown}
      onSave={onSave}
    />
  );
}
