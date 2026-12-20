/**
 * Select and Multi-select (PEN-267, B6): an option as a coloured chip, and the picker that
 * chooses a property's options: a field that finds an option or creates one, the options with
 * the chosen ones checked, then Clear and Edit Options…. The Metadata tab's Properties section
 * uses it, and a base's cells do too.
 */
import { findOption, type PropertyOption } from '@penmoss/core/properties';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { anchoredStyle, useAnchoredPlace } from '../shell/anchored';
import { useTrackedDialog } from '../analytics/dialog';
import { PickerField, PickerListbox } from '../shell/picker';
import { usePickerList } from '../shell/picker-list';
import { usePopover } from '../shell/popover';
import { optionHex } from './options';
import './options.css';

/** An option's chip: its text on a tint of its colour; a value not (yet) an option is Slate. */
export function OptionChip({
  value,
  options,
  children,
}: {
  readonly value: string;
  readonly options: readonly PropertyOption[];
  readonly children?: ReactNode;
}) {
  const colour = findOption(options, value)?.colour;
  return (
    <span className="opt-chip" style={{ '--opt': optionHex(colour) } as CSSProperties}>
      <span className="opt-chip-text" data-user-text="">
        {value}
      </span>
      {children}
    </span>
  );
}

type Row =
  | { readonly kind: 'option'; readonly option: PropertyOption }
  | { readonly kind: 'create'; readonly value: string };

/**
 * A property's option picker: `face` is its button's content, `selected` the values chosen now.
 * Picking an option sets it (Select) or adds or takes it out (Multi-select, which stays open).
 */
export function OptionPicker({
  name,
  multiple,
  options,
  selected,
  face,
  buttonLabel,
  className = 'opt-button',
  onPick,
  onCreate,
  onClear,
  onEditOptions,
  'data-event': event,
}: {
  /** The property's name, which names the picker. */
  readonly name: string;
  readonly multiple: boolean;
  readonly options: readonly PropertyOption[];
  readonly selected: readonly string[];
  readonly face: ReactNode;
  /** The button's accessible name (its value said with the property's name). */
  readonly buttonLabel: string;
  readonly className?: string;
  readonly onPick: (value: string) => void;
  /** A new option, typed in the field; it is chosen too. */
  readonly onCreate: (value: string) => void;
  readonly onClear: () => void;
  readonly onEditOptions: () => void;
  /** The opener's own tracked id, a literal at the caller. */
  readonly 'data-event': string;
}) {
  const { open, setOpen, button, panel, close, onPanelKeyDown } = usePopover();
  const [scrollTick, setScrollTick] = useState(0);
  // Keep the portaled popover aligned with its button when a table or pane scrolls or resizes.
  useEffect(() => {
    if (!open) return;
    const bump = (event: Event) => {
      if (panel.current && event.target instanceof Node && panel.current.contains(event.target)) {
        return;
      }
      setScrollTick((value) => value + 1);
    };
    window.addEventListener('scroll', bump, true);
    window.addEventListener('resize', bump);
    return () => {
      window.removeEventListener('scroll', bump, true);
      window.removeEventListener('resize', bump);
    };
  }, [open, panel]);
  // Fixed beside its button, above or below as there is room: portaled to document.body so a
  // table cell's stacking context or scroller never clips or scrolls it (PEN-311, Feedback 14 Dec).
  const place = useAnchoredPlace(
    panel,
    () => (open ? button.current?.getBoundingClientRect() : null),
    [open, options.length, scrollTick],
    { flip: true },
  );
  // A hidden panel can't take focus: the field takes it once the panel is placed.
  useEffect(() => {
    if (place) {
      panel.current
        ?.querySelector<HTMLInputElement>('.opt-find input')
        ?.focus({ preventScroll: true });
    }
  }, [place, panel]);
  const menu = open ? (
    <div
      ref={panel}
      className="menu opt-menu"
      role="dialog"
      aria-label={name}
      data-testid="option-menu"
      style={anchoredStyle(place)}
      onKeyDown={onPanelKeyDown}
    >
      <OptionList
        name={name}
        options={options}
        selected={selected}
        onPick={(value) => {
          onPick(value);
          if (!multiple) close(true);
        }}
        onCreate={(value) => {
          onCreate(value);
          if (!multiple) close(true);
        }}
        onClose={() => close(true)}
      />
      <div className="menu-sep" role="separator" />
      <button
        type="button"
        className="menu-item"
        data-ui="item"
        data-event="note.properties.option-clear"
        data-testid="option-clear"
        disabled={selected.length === 0}
        onClick={() => {
          onClear();
          close(true);
        }}
      >
        <Icon name="close" />
        <span className="menu-label">Clear</span>
      </button>
      <button
        type="button"
        className="menu-item"
        data-ui="item"
        data-event="note.properties.edit-options"
        data-testid="option-edit"
        onClick={() => {
          close(false);
          onEditOptions();
        }}
      >
        <Icon name="pencil" />
        <span className="menu-label">Edit Options…</span>
      </button>
    </div>
  ) : null;
  return (
    <div className="menu-anchor opt-anchor">
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={buttonLabel}
        data-ui="menu"
        data-event={event}
        data-testid="option-picker"
        onClick={() => setOpen(!open)}
      >
        {face}
      </button>
      {menu ? createPortal(menu, document.body) : null}
    </div>
  );
}

/** The find-or-create field and the options under it, with the keys every picker has. */
function OptionList({
  name,
  options,
  selected,
  onPick,
  onCreate,
  onClose,
}: {
  readonly name: string;
  readonly options: readonly PropertyOption[];
  readonly selected: readonly string[];
  readonly onPick: (value: string) => void;
  readonly onCreate: (value: string) => void;
  readonly onClose: () => void;
}) {
  const tracked = useTrackedDialog('propertyChoose');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const id = useId();
  const text = query.trim();
  const key = text.toLowerCase();
  const rows: Row[] = [
    ...options
      .filter((option) => !key || option.value.toLowerCase().includes(key))
      .map((option) => ({ kind: 'option' as const, option })),
    ...(text && !findOption(options, text) ? [{ kind: 'create' as const, value: text }] : []),
  ];
  const choose = (row: Row | undefined) => {
    if (!row) return;
    tracked.done();
    setQuery('');
    setActive(0);
    if (row.kind === 'create') onCreate(row.value);
    else onPick(row.option.value);
  };
  const picker = usePickerList({
    items: rows,
    active,
    setActive,
    onChoose: (index) => choose(rows[index]),
    onClose,
  });
  return (
    <>
      <div className="opt-find">
        <PickerField
          picker={picker}
          dialog="propertyChoose"
          className="input"
          placeholder="Find or Create an Option"
          aria-label="Find or Create an Option"
          data-testid="option-find"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
      </div>
      <PickerListbox picker={picker} label={name} className="opt-list">
        {rows.map((row, index) =>
          row.kind === 'option' ? (
            <div
              key={`o:${row.option.value}`}
              {...picker.optionProps(index)}
              aria-checked={selected.includes(row.option.value)}
              className="menu-item opt-row"
              data-ui="item"
              data-event="note.properties.option"
              data-testid="option"
              data-option={row.option.value}
              onClick={() => choose(row)}
            >
              <OptionChip value={row.option.value} options={options} />
              {selected.includes(row.option.value) ? (
                <Icon name="check" className="opt-check" />
              ) : null}
            </div>
          ) : (
            <div
              key={`${id}-create`}
              {...picker.optionProps(index)}
              className="menu-item opt-row"
              data-ui="item"
              data-event="note.properties.option-create"
              data-testid="option-create"
              onClick={() => choose(row)}
            >
              <Icon name="plus" />
              <span className="menu-label">{`Create “${row.value}”`}</span>
            </div>
          ),
        )}
      </PickerListbox>
      {rows.length === 0 ? <p className="opt-empty muted">No options yet.</p> : null}
    </>
  );
}
