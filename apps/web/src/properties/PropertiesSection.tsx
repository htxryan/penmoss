/**
 * The Metadata tab's Properties section (PEN-208 T2, A1756): the note's custom properties, in
 * their order, each with the control for its type, as Obsidian shows them. A property's name
 * opens its menu (Rename…, its type, Edit Options… for a Select or Multi-select, Remove
 * Property); Add Property… names a new one, suggesting the names other notes in the notebook
 * use. A Select or Multi-select picks from the notebook's options (PEN-267, B6), which its
 * property schema keeps. Android's Metadata sheet has the same section.
 */
import {
  convertPropertyValue,
  isChoiceType,
  optionValuesOf,
  withOptions,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  propertyNameMessage,
  propertyNameProblem,
  propertyTypeOf,
  type Property,
  type PropertyOption,
  type PropertySchema,
  type PropertyType,
  type PropertyValue,
  type SettablePropertyType,
} from '@penmoss/core/properties';
import {
  propertyProblem,
  readProperties,
  removeProperty,
  renameProperty,
  setProperty,
} from '@penmoss/model/properties';
import { ALIASES_PROPERTY } from '@penmoss/core/aliases';
import type { Yjs14Replica } from '@penmoss/model/yjs14';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { record } from '../analytics';
import { ConfirmBlock, Menu, MenuItem } from '../shell';
import { useSource } from '../sources';
import { showToast } from '../toasts';
import { useWorkspace, useWorkspaceState } from '../workspace';
import { EditOptionsDialog } from './EditOptions';
import { useNoteList, useNotes } from '../notes';
import { OptionChip, OptionPicker } from './OptionPicker';
import { valueTyped } from './typed-value';
import './properties-section.css';

type SettableType = SettablePropertyType;

/** The note's document, read again whenever it changes (a few attributes). */
function useDocVersion(replica: Yjs14Replica | null): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!replica) return;
    return replica.onUpdate(() => setVersion((v) => v + 1));
  }, [replica]);
  return version;
}

/** A new property's first value: empty, as its type has it. */
function emptyValue(type: SettableType): PropertyValue {
  if (type === 'checkbox') return false;
  if (type === 'list' || type === 'multiselect') return [];
  return null;
}

/** A value as one line of text, for a text field or the Other row. */
function valueText(value: PropertyValue): string {
  if (value === null) return '';
  // A list's items as one line, as Android shows them in its questions.
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value.join(', ');
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/** A text, number or date field that saves on Enter or when it loses focus; Esc puts it back. */
function FieldValue({
  name,
  value,
  type,
  onSave,
}: {
  name: string;
  value: PropertyValue;
  type: 'text' | 'number' | 'date' | 'datetime';
  onSave: (value: PropertyValue) => void;
}) {
  const shown = valueText(value);
  const [draft, setDraft] = useState<string | null>(null);
  // A date and time with seconds or a zone can't sit in a datetime-local field: shown as text.
  const local = type === 'datetime' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(shown);
  const inputType =
    type === 'number'
      ? 'number'
      : type === 'date'
        ? 'date'
        : local || (shown === '' && type === 'datetime')
          ? 'datetime-local'
          : 'text';
  const commit = (field: HTMLInputElement) => {
    if (draft === null && !field.validity.badInput) return;
    const text = (draft ?? '').trim();
    setDraft(null);
    // Read as core reads every app's fields: what can't be one (a Number that isn't) is dropped.
    const value = valueTyped(type, text, field);
    if (text === shown) return;
    if (value !== undefined) onSave(value);
  };
  return (
    <input
      className="input prop-input"
      type={inputType}
      aria-label={name}
      data-event="note.properties.edit"
      data-testid="property-value"
      value={draft ?? shown}
      step={type === 'number' ? 'any' : undefined}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => commit(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === 'Escape' && draft !== null) {
          event.stopPropagation();
          setDraft(null);
        }
      }}
    />
  );
}

/** A list's items as chips, each with ×, and a field that adds one on Enter or a comma. */
function ListValue({
  name,
  items,
  onSave,
}: {
  name: string;
  items: readonly string[];
  onSave: (value: PropertyValue) => void;
}) {
  const [draft, setDraft] = useState('');
  const addAll = (texts: readonly string[]) => {
    const fresh = texts.map((text) => text.trim()).filter((text) => text !== '');
    const next = [...new Set([...items, ...fresh])];
    if (fresh.some((text) => !items.includes(text))) onSave(next);
  };
  const add = () => {
    setDraft('');
    addAll([draft]);
  };
  return (
    <div className="prop-list">
      <ul className="note-tag-list" role="list" aria-label={name}>
        {items.map((item) => (
          <li key={item} className="tag-chip">
            <span className="tag-chip-name" data-user-text="">
              {item}
            </span>
            <button
              type="button"
              className="tag-chip-remove"
              data-ui="item"
              data-event="note.properties.list-remove"
              aria-label={`Remove “${item}” from ${name}`}
              data-tip={`Remove “${item}”`}
              onClick={() => onSave(items.filter((each) => each !== item))}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ul>
      <input
        className="input prop-input"
        aria-label={`Add to ${name}`}
        placeholder="Add…"
        data-event="note.properties.list-add"
        data-testid="property-list-add"
        value={draft}
        onChange={(event) => {
          // Each comma ends an item, typed or pasted (“one, two, three”).
          const parts = event.target.value.split(',');
          const last = parts.pop() ?? '';
          setDraft(parts.length > 0 ? last.trimStart() : last);
          if (parts.length > 0) addAll(parts);
        }}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            add();
          } else if (event.key === 'Backspace' && draft === '' && items.length > 0) {
            onSave(items.slice(0, -1));
          }
        }}
      />
    </div>
  );
}

/** A Select's or Multi-select's value: its chips, a button that opens the option picker. */
function ChoiceValue({
  name,
  value,
  multiple,
  options,
  onSave,
  onCreate,
  onEditOptions,
}: {
  name: string;
  value: PropertyValue;
  multiple: boolean;
  options: readonly PropertyOption[];
  onSave: (value: PropertyValue) => void;
  onCreate: (value: string) => void;
  onEditOptions: () => void;
}) {
  const chosen = optionValuesOf(value);
  return (
    <OptionPicker
      name={name}
      multiple={multiple}
      options={options}
      selected={chosen}
      buttonLabel={chosen.length > 0 ? `${name}: ${chosen.join(', ')}` : `${name}: Empty`}
      className="opt-button prop-choice"
      data-event="note.properties.choose"
      face={
        chosen.length > 0 ? (
          <span className="opt-chips">
            {chosen.map((each) => (
              <OptionChip key={each} value={each} options={options} />
            ))}
          </span>
        ) : (
          <span className="opt-placeholder">Empty</span>
        )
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
        onCreate(text);
        onSave(multiple ? [...chosen.filter((each) => each !== text), text] : text);
      }}
      onClear={() => onSave(multiple ? [] : null)}
      onEditOptions={onEditOptions}
    />
  );
}

/** One property's row: its name (a menu) and its value's control. */
function PropertyRow({
  doc,
  property,
  schema,
  onAddOptions,
  onRename,
  onRetype,
  onEditOptions,
  onRemove,
}: {
  doc: Yjs14Replica['doc'];
  property: Property;
  schema: PropertySchema;
  onAddOptions: (values: readonly string[]) => void;
  onRename: () => void;
  onRetype: (to: SettableType) => void;
  onEditOptions: () => void;
  onRemove: () => void;
}) {
  const { name, value } = property;
  const type = propertyTypeOf(property, schema);
  // An emptied field keeps its type (an empty Number is still a Number field).
  const save = (next: PropertyValue) => {
    // A value set here that isn't an option yet becomes one (B6).
    if (isChoiceType(type)) onAddOptions(optionValuesOf(next));
    setProperty(doc, name, next, null, type === 'other' ? undefined : type);
  };
  let control;
  if (type === 'checkbox') {
    control = (
      <input
        type="checkbox"
        className="prop-check"
        aria-label={name}
        data-event="note.properties.edit"
        data-testid="property-value"
        checked={value === true}
        onChange={(event) => save(event.target.checked)}
      />
    );
  } else if (type === 'list') {
    control = <ListValue name={name} items={value as readonly string[]} onSave={save} />;
  } else if (isChoiceType(type)) {
    control = (
      <ChoiceValue
        name={name}
        value={value}
        multiple={type === 'multiselect'}
        options={schema[name]?.options ?? []}
        onSave={save}
        onCreate={(text) => onAddOptions([text])}
        onEditOptions={onEditOptions}
      />
    );
  } else if (type === 'other') {
    control = (
      <code
        className="prop-other"
        data-testid="property-value"
        data-tip="Set by an agent or another app; shown as written"
      >
        {valueText(value)}
      </code>
    );
  } else {
    control = (
      <FieldValue key={valueText(value)} name={name} value={value} type={type} onSave={save} />
    );
  }
  return (
    <div className="prop-row" role="listitem" data-testid="property" data-property={name}>
      <Menu
        label={`${name}: ${PROPERTY_TYPE_NAMES[type]}`}
        icon="more"
        face={
          <span className="prop-name-text" data-user-text="">
            {name}
          </span>
        }
        className="prop-name"
        title={PROPERTY_TYPE_NAMES[type]}
        testId="property-name"
        data-event="note.properties.menu"
      >
        <MenuItem icon="pencil" data-event="note.properties.rename" onClick={onRename}>
          Rename…
        </MenuItem>
        {isChoiceType(type) ? (
          <MenuItem
            icon="list"
            data-event="note.properties.edit-options"
            data-testid="property-edit-options"
            onClick={onEditOptions}
          >
            Edit Options…
          </MenuItem>
        ) : null}
        <div className="menu-sep" role="separator" />
        {PROPERTY_TYPES.map((each) => (
          <button
            key={each}
            type="button"
            role="menuitemradio"
            aria-checked={each === type}
            tabIndex={-1}
            className="menu-item"
            data-ui="item"
            data-event="note.properties.type"
            data-testid={`property-type-${each}`}
            onClick={() => {
              if (each !== type) onRetype(each);
            }}
          >
            <span className="menu-check" aria-hidden="true">
              {each === type ? <Icon name="check" /> : null}
            </span>
            <span className="menu-label">{PROPERTY_TYPE_NAMES[each]}</span>
          </button>
        ))}
        <div className="menu-sep" role="separator" />
        <MenuItem
          icon="trash"
          danger
          data-event="note.properties.remove"
          data-testid="property-remove"
          onClick={onRemove}
        >
          Remove Property
        </MenuItem>
      </Menu>
      {control}
    </div>
  );
}

/** Add Property…'s form, or Rename…'s: a name (suggested from other notes) and, to add, a type. */
function NameForm({
  id,
  initial,
  type: initialType,
  known,
  problem,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  id: string;
  initial: string;
  type: SettableType | null;
  known: ReadonlyMap<string, PropertyType>;
  problem: (name: string) => string | null;
  submitLabel: string;
  onSubmit: (name: string, type: SettableType) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [type, setType] = useState<SettableType>(initialType ?? 'text');
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <form
      className="prop-form"
      data-testid="property-form"
      onSubmit={(event) => {
        event.preventDefault();
        const clean = name.trim();
        const why = problem(clean);
        if (why) {
          setError(why);
          field.current?.focus();
          return;
        }
        onSubmit(clean, type);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <input
        ref={field}
        className="input prop-input"
        aria-label="Property Name"
        placeholder="Name"
        list={`${id}-names`}
        autoComplete="off"
        spellCheck={false}
        data-testid="property-form-name"
        value={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => {
          const next = event.target.value;
          setName(next);
          setError(null);
          // A name chosen from the suggestions (the list's pick replaces the text), as Android's chip.
          const input = event.nativeEvent as InputEvent;
          if (input.inputType === 'insertReplacementText' && known.has(next.trim())) {
            record('click', 'note.properties.suggestion');
          }
          // A name other notes use brings its type, until a type is picked here.
          const used = known.get(next.trim());
          if (initialType !== null && !typed && used && used !== 'other') setType(used);
        }}
      />
      <datalist id={`${id}-names`}>
        {[...known.keys()].map((each) => (
          <option key={each} value={each} />
        ))}
      </datalist>
      {initialType !== null ? (
        <Select
          size="small"
          aria-label="Type"
          data-event="note.properties.add-type"
          data-testid="property-form-type"
          value={type}
          onChange={(event) => {
            setTyped(true);
            setType(event.target.value as SettableType);
          }}
        >
          {PROPERTY_TYPES.map((each) => (
            <option key={each} value={each}>
              {PROPERTY_TYPE_NAMES[each]}
            </option>
          ))}
        </Select>
      ) : null}
      {error ? (
        <p className="prop-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : null}
      <div className="prop-form-actions">
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="note.properties.form-confirm"
          data-testid="property-form-submit"
        >
          {submitLabel}
        </button>
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="note.properties.form-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

export function PropertiesSection({
  replica,
  noteId,
}: {
  replica: Yjs14Replica | null;
  /** The note's id, so its own values count as they are now, not as the list last saw them. */
  noteId?: string;
}) {
  const id = useId();
  useDocVersion(replica);
  const list = useNoteList();
  const notes = useNotes();
  const workspace = useWorkspace();
  const stored = useWorkspaceState().snapshot.propertySchema;
  const schema: PropertySchema = useMemo(() => stored ?? {}, [stored]);
  const notebook = useSource()?.name ?? 'This Notebook';
  const [editingOptions, setEditingOptions] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [retyping, setRetyping] = useState<{ name: string; to: SettableType } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const doc = replica?.doc ?? null;
  const properties = doc ? readProperties(doc) : [];
  // The names other notes use, with their types (the first seen wins), for Add Property….
  const known = useMemo(() => {
    const names = new Map<string, PropertyType>();
    for (const [name, entry] of Object.entries(schema)) names.set(name, entry.type);
    for (const entry of list) {
      for (const [name, type] of Object.entries(entry.propertyTypes ?? {})) {
        if (!names.has(name)) names.set(name, type);
      }
    }
    // A note's other names (PEN-365) are always on offer, as a list.
    if (!names.has(ALIASES_PROPERTY)) names.set(ALIASES_PROPERTY, 'list');
    return names;
  }, [list, schema]);
  // Each option's notes, for Edit Options….
  const uses = (name: string): Record<string, number> => {
    const out: Record<string, number> = {};
    const count = (held: PropertyValue | undefined) => {
      if (held === undefined) return;
      for (const each of new Set(optionValuesOf(held))) out[each] = (out[each] ?? 0) + 1;
    };
    for (const entry of list) if (entry.id !== noteId) count(entry.properties?.[name]);
    count(properties.find((property) => property.name === name)?.value);
    return out;
  };
  /**
   * The schema made to give `name` type `to` (PEN-267): a Select or Multi-select keeps the
   * options it has and gains the values notes hold now; another type leaves the schema, so each
   * note's value says its type again.
   */
  const giveType = (name: string, to: SettableType, also: readonly string[] = []) => {
    const current = schema[name];
    if (isChoiceType(to)) {
      const held = list.flatMap((entry) => {
        const value = entry.properties?.[name];
        return value === undefined ? [] : optionValuesOf(value);
      });
      workspace.setPropertySchemaEntry(
        name,
        withOptions({ type: to, options: current?.options ?? [] }, [...held, ...also]),
      );
    } else if (current) {
      workspace.setPropertySchemaEntry(name, null);
    }
  };
  if (!doc) return null;
  const own = new Set(properties.map((property) => property.name));
  const suggestions = new Map([...known].filter(([name]) => !own.has(name)));
  const retype = (name: string, to: SettableType, force = false) => {
    const current = properties.find((property) => property.name === name);
    if (!current) return;
    const converted = convertPropertyValue(current.value, to);
    if (!converted.lossless && !force) {
      setRetyping({ name, to });
      return;
    }
    setRetyping(null);
    giveType(name, to, optionValuesOf(converted.value));
    setProperty(doc, name, converted.value, null, to);
  };
  // Removing one with a value asks first (it goes with it); an empty one goes at once.
  const remove = (name: string, force = false) => {
    const current = properties.find((property) => property.name === name);
    if (!current) return;
    if (!force && valueText(current.value) !== '') {
      setRemoving(name);
      return;
    }
    setRemoving(null);
    removeProperty(doc, name);
  };
  const removal = removing ? properties.find((property) => property.name === removing) : undefined;
  const pending = retyping
    ? properties.find((property) => property.name === retyping.name)
    : undefined;
  return (
    <>
      <h3 className="info-subheading" id={`${id}-h`}>
        Properties
      </h3>
      {properties.length > 0 ? (
        <div className="props" role="list" aria-labelledby={`${id}-h`} data-testid="properties">
          {properties.map((property) =>
            renaming === property.name ? (
              <NameForm
                key={property.name}
                id={`${id}-rename`}
                initial={property.name}
                type={null}
                known={new Map()}
                submitLabel="Rename"
                problem={(name) =>
                  name === property.name
                    ? null
                    : (propertyNameProblem(name) ??
                      (own.has(name) ? propertyNameMessage('taken', name) : null))
                }
                onSubmit={(name) => {
                  renameProperty(doc, property.name, name);
                  setRenaming(null);
                }}
                onCancel={() => setRenaming(null)}
              />
            ) : (
              <PropertyRow
                key={property.name}
                doc={doc}
                property={property}
                schema={schema}
                onAddOptions={(values) => workspace.addPropertyOptions(property.name, values)}
                onRename={() => setRenaming(property.name)}
                onRetype={(to) => retype(property.name, to)}
                onEditOptions={() => setEditingOptions(property.name)}
                onRemove={() => remove(property.name)}
              />
            ),
          )}
        </div>
      ) : null}
      {removal ? (
        <ConfirmBlock
          className="prop-confirm"
          testId="property-remove-ask"
          onCancel={() => setRemoving(null)}
          title={`Remove “${removal.name}”?`}
        >
          <p className="muted">{`Its value, “${valueText(removal.value)}”, goes with it.`}</p>
          <div className="prop-form-actions">
            <button
              type="button"
              className="btn danger"
              data-ui="submit"
              data-event="note.properties.remove-confirm"
              data-testid="property-remove-confirm"
              onClick={() => remove(removal.name, true)}
            >
              Remove Property
            </button>
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="note.properties.remove-cancel"
              onClick={() => setRemoving(null)}
            >
              Cancel
            </button>
          </div>
        </ConfirmBlock>
      ) : null}
      {retyping && pending ? (
        <ConfirmBlock
          className="prop-confirm"
          testId="property-retype"
          onCancel={() => setRetyping(null)}
          title={`Change “${pending.name}” to ${PROPERTY_TYPE_NAMES[retyping.to]}?`}
        >
          <p className="muted">
            {`Its value, “${valueText(pending.value)}”, can’t be kept as ${PROPERTY_TYPE_NAMES[retyping.to].toLowerCase()} and will be cleared.`}
          </p>
          <div className="prop-form-actions">
            <button
              type="button"
              className="btn danger"
              data-ui="submit"
              data-event="note.properties.retype-confirm"
              data-testid="property-retype-confirm"
              onClick={() => retype(retyping.name, retyping.to, true)}
            >
              Change Type
            </button>
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="note.properties.retype-cancel"
              onClick={() => setRetyping(null)}
            >
              Cancel
            </button>
          </div>
        </ConfirmBlock>
      ) : null}
      {adding ? (
        <NameForm
          id={`${id}-add`}
          initial=""
          type="text"
          known={suggestions}
          submitLabel="Add"
          problem={(name) =>
            propertyProblem(doc, name, null) ??
            (own.has(name) ? propertyNameMessage('taken', name) : null)
          }
          onSubmit={(name, type) => {
            if (isChoiceType(type) || schema[name]) giveType(name, type);
            setProperty(doc, name, emptyValue(type), null, type);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button
          type="button"
          className="btn prop-add"
          data-ui="submit"
          data-event="note.properties.add"
          data-testid="property-add"
          onClick={() => setAdding(true)}
        >
          <Icon name="plus" size={14} />
          Add Property…
        </button>
      )}
      {editingOptions && isChoiceType(schema[editingOptions]?.type) ? (
        <EditOptionsDialog
          name={editingOptions}
          notebook={notebook}
          options={schema[editingOptions]?.options ?? []}
          uses={uses(editingOptions)}
          onCancel={() => setEditingOptions(null)}
          onSave={({ options, renames, deleted }) => {
            const name = editingOptions;
            setEditingOptions(null);
            workspace.setPropertySchemaEntry(name, { type: schema[name]!.type, options });
            if (Object.keys(renames).length === 0 && deleted.size === 0) return;
            notes.changeOptions(name, renames, deleted).catch((error: unknown) => {
              showToast({
                text: `Couldn’t change every note’s ${name}: ${error instanceof Error ? error.message : String(error)}`,
                tone: 'error',
                testId: 'edit-options-error',
              });
            });
          }}
        />
      ) : null}
    </>
  );
}
