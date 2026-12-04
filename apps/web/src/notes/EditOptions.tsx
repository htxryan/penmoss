/**
 * Edit Options… (PEN-267, B6): a Select's or Multi-select's options for the whole notebook, in
 * order (boards and groups follow it), each with its colour and how many notes use it. Rename,
 * recolour, reorder (drag, or the arrows) and delete, asked first with the notes that lose it;
 * nothing changes until Save, which renames the option in those notes and clears a deleted one.
 */
import {
  cleanOptionValue,
  nextOptionColour,
  PROPERTY_OPTION_COLOURS,
  PROPERTY_OPTION_LIMITS,
  type PropertyOption,
  type PropertyOptionColour,
} from '@penmoss/core/properties';
import { counted } from '@penmoss/core/words';
import { Icon } from '@penmoss/ui/icons';
import { useRef, useState } from 'react';
import { useTypedLength } from '../analytics/typed';
import { ConfirmBlock } from '../shell/ConfirmBlock';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { onGridKeyDown, usePopover } from '../shell/popover';
import {
  optionColourName,
  optionHex,
  optionsEdit,
  type DraftOption,
  type OptionsEdit,
} from './options';

interface Draft extends DraftOption {
  readonly key: number;
}

/** Why the draft can't be saved (two options alike), or null. */
function draftProblem(rows: readonly Draft[]): string | null {
  const seen = new Set<string>();
  for (const row of rows) {
    const value = cleanOptionValue(row.value);
    if (value === null) continue;
    if (seen.has(value.toLowerCase())) return `There are two options called “${value}”.`;
    seen.add(value.toLowerCase());
  }
  return null;
}

/** An option's colour button and its palette. */
function Swatch({
  value,
  colour,
  onPick,
}: {
  readonly value: string;
  readonly colour: PropertyOptionColour;
  readonly onPick: (colour: PropertyOptionColour) => void;
}) {
  const { open, setOpen, button, panel, close, onPanelKeyDown } = usePopover();
  return (
    <div className="menu-anchor">
      <button
        ref={button}
        type="button"
        className="opt-swatch"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`Colour of ${value || 'This Option'}: ${optionColourName(colour)}`}
        data-ui="menu"
        data-event="property-options.colour"
        onClick={() => setOpen(!open)}
      >
        <span style={{ background: optionHex(colour) }} />
      </button>
      {open ? (
        <div
          ref={panel}
          className="opt-palette"
          role="group"
          aria-label="Colour"
          onKeyDown={(event) => {
            onPanelKeyDown(event);
            if (!event.defaultPrevented) onGridKeyDown(event, 5);
          }}
        >
          {PROPERTY_OPTION_COLOURS.map((each) => (
            <button
              key={each}
              type="button"
              data-grid-item=""
              tabIndex={each === colour ? 0 : -1}
              aria-label={optionColourName(each)}
              aria-pressed={each === colour}
              data-ui="item"
              data-event="property-options.swatch"
              style={{ background: optionHex(each) }}
              onClick={() => {
                onPick(each);
                close(true);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export type { OptionsEdit };

export function EditOptionsDialog({
  name,
  notebook,
  options,
  uses,
  onSave,
  onCancel,
}: {
  /** The property's name. */
  readonly name: string;
  /** The notebook's name, which the options belong to. */
  readonly notebook: string;
  readonly options: readonly PropertyOption[];
  /** How many notes hold each option. */
  readonly uses: Readonly<Record<string, number>>;
  readonly onSave: (edit: OptionsEdit) => void;
  readonly onCancel: () => void;
}) {
  const next = useRef(options.length);
  const [rows, setRows] = useState<Draft[]>(() =>
    options.map((option, key) => ({ key, original: option.value, ...option })),
  );
  const [adding, setAdding] = useState('');
  const [confirming, setConfirming] = useState<number | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const typedNew = useTypedLength('propertyOptions', 'name', adding);
  const problem = draftProblem(rows);
  const addText = cleanOptionValue(adding);
  const exists =
    addText !== null &&
    rows.some((row) => cleanOptionValue(row.value)?.toLowerCase() === addText.toLowerCase());
  const canAdd = addText !== null && !exists && rows.length < PROPERTY_OPTION_LIMITS.count;
  const set = (key: number, change: Partial<Draft>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const move = (from: number, to: number) =>
    setRows((current) => {
      if (to < 0 || to >= current.length) return current;
      const out = [...current];
      const [row] = out.splice(from, 1);
      out.splice(to, 0, row!);
      return out;
    });
  const add = () => {
    if (!canAdd) return;
    setRows((current) => [
      ...current,
      {
        key: next.current++,
        value: addText,
        original: null,
        colour: nextOptionColour(current.length),
      },
    ]);
    setAdding('');
  };
  return (
    <ConfirmDialog
      title={`${name} Options`}
      className="confirm opt-dialog"
      dialog="propertyOptions"
      testId="edit-options"
      onCancel={onCancel}
      onSubmit={() => {
        if (problem) return;
        onSave(optionsEdit(options, rows));
      }}
    >
      <p className="muted t-help">
        {`Every note in ${notebook} with a ${name} uses these options and colours. Drag to reorder: boards and groups follow this order.`}
      </p>
      <ul className="opt-rows" aria-label={`${name} Options`}>
        {rows.map((row, index) => {
          const used = row.original === null ? 0 : (uses[row.original] ?? 0);
          const label = row.value || `Option ${index + 1}`;
          return (
            <li
              key={row.key}
              data-testid="edit-option"
              data-dragging={dragging === index ? '' : undefined}
              onDragOver={(event) => {
                if (dragging === null) return;
                event.preventDefault();
                if (dragging !== index) {
                  move(dragging, index);
                  setDragging(index);
                }
              }}
            >
              <div className="opt-edit-row">
                <span
                  className="opt-grip"
                  draggable
                  aria-hidden="true"
                  data-event="property-options.drag"
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'move';
                    setDragging(index);
                  }}
                  onDragEnd={() => setDragging(null)}
                >
                  <Icon name="grip" size={14} />
                </span>
                <Swatch
                  value={row.value}
                  colour={row.colour}
                  onPick={(colour) => set(row.key, { colour })}
                />
                <input
                  className="input"
                  aria-label={`Name of Option ${index + 1}`}
                  data-testid="edit-option-name"
                  data-typed="propertyOptions"
                  data-typed-field="other"
                  maxLength={PROPERTY_OPTION_LIMITS.value}
                  value={row.value}
                  onChange={(event) => set(row.key, { value: event.target.value })}
                />
                <span className="opt-uses">{counted(used, 'note')}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Move ${label} Up`}
                  data-tip="Move Up"
                  data-ui="item"
                  data-event="property-options.up"
                  disabled={index === 0}
                  onClick={() => move(index, index - 1)}
                >
                  <Icon name="chevU" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Move ${label} Down`}
                  data-tip="Move Down"
                  data-ui="item"
                  data-event="property-options.down"
                  disabled={index === rows.length - 1}
                  onClick={() => move(index, index + 1)}
                >
                  <Icon name="chevD" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete ${label}`}
                  data-tip="Delete Option"
                  data-ui="item"
                  data-event="property-options.delete"
                  data-testid="edit-option-delete"
                  onClick={() => setConfirming(row.key)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
              {confirming === row.key ? (
                <ConfirmBlock
                  className="opt-confirm"
                  title={`Delete “${label}”?`}
                  testId="edit-option-ask"
                  onCancel={() => setConfirming(null)}
                >
                  <p className="muted">
                    {used > 0
                      ? `${counted(used, 'note')} ${used === 1 ? 'loses' : 'lose'} this ${name} when you save; their files keep everything else.`
                      : 'No note uses it.'}
                  </p>
                  <div className="confirm-actions">
                    <button
                      type="button"
                      className="btn"
                      data-ui="dismiss"
                      data-event="property-options.delete-cancel"
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn danger"
                      data-ui="submit"
                      data-event="property-options.delete-confirm"
                      data-testid="edit-option-delete-confirm"
                      onClick={() => {
                        setRows((current) => current.filter((each) => each.key !== row.key));
                        setConfirming(null);
                      }}
                    >
                      Delete Option
                    </button>
                  </div>
                </ConfirmBlock>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="opt-add">
        <input
          {...typedNew}
          className="input"
          placeholder="New Option"
          aria-label="New Option"
          data-testid="edit-option-new"
          maxLength={PROPERTY_OPTION_LIMITS.value}
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              add();
            }
          }}
        />
        <button
          type="button"
          className="btn"
          data-ui="item"
          data-event="property-options.add"
          data-testid="edit-option-add"
          disabled={!canAdd}
          onClick={add}
        >
          <Icon name="plus" size={14} />
          Add Option
        </button>
      </div>
      {problem ? (
        <p className="prop-error" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="property-options.cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="property-options.save"
          data-testid="edit-options-save"
          disabled={problem !== null}
        >
          Save
        </button>
      </div>
    </ConfirmDialog>
  );
}
