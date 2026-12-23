/**
 * The Properties page (PEN-377, `/properties`): every property the notes have, one compact table
 * per notebook as the Tags page has, each with its type, how many notes have it and a Select's
 * options, narrowed by the filter at the top. It is where properties are managed across a
 * notebook: Change Type, Edit Options…, Rename… (in every note and every base that names it) and
 * Delete… (asked first); the count lists the notes. Each acts on that notebook only, and its toast
 * says how many notes changed.
 */
import {
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  isChoiceType,
  optionValuesOf,
  propertyNameProblem,
  propertyRows,
  withOptions,
  type PropertyRow,
  type PropertySchemaEntry,
  type SettablePropertyType,
} from '@penmoss/core/properties';
import { counted } from '@penmoss/core/words';
import { isNoteKind } from '@penmoss/model/note';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon } from '@penmoss/ui/icons';
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import { EditOptionsDialog } from './EditOptions';
import { displayTitle, useNoteList, useNotes, type NoteListEntry } from '../notes';
import { OptionChip } from './OptionPicker';
import { linkHandler, notePath } from '../router';
import { ConfirmDialog, useGrowingList } from '../shell';
import { type GitSource, SourceScope, useSource, useSourcesState } from '../sources';
import { type TagDone, TagDoneToast } from '../tags';
import { showToast } from '../toasts';
import { useWorkspace, useWorkspaceState } from '../workspace';
import './properties.css';
import { bestEffort } from '@penmoss/core/best-effort';

const notesText = (n: number) => counted(n, 'note');

/** What Rename… says (Android's snackbar says the same): the notes, bases, and those that kept theirs (B4). */
const renamedText = (from: string, to: string, notes: number, bases: number, kept: number) =>
  `Renamed ${from} to ${to} in ${notesText(notes)}` +
  (bases > 0 ? ` and ${counted(bases, 'base')}.` : '.') +
  (kept > 0 ? ` ${notesText(kept)} already had a different ${to}, and kept it.` : '');

export function PropertiesPage() {
  const sources = useSourcesState().all;
  const any = useAnyProperties(sources);
  const [query, setQuery] = useState('');
  return (
    <section
      className="tags-page props-page"
      aria-labelledby="props-page-heading"
      data-testid="properties-page"
    >
      <div className="tags-page-top">
        <h2 id="props-page-heading">Properties</h2>
        {any ? (
          <div className="tags-page-tools">
            <label className="tags-filter tags-page-filter">
              <Icon name="search" size={14} />
              <input
                className="input"
                type="search"
                aria-label="Filter Properties"
                placeholder="Filter properties"
                value={query}
                data-testid="properties-filter"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query) {
                    event.preventDefault();
                    setQuery('');
                  }
                }}
              />
            </label>
          </div>
        ) : null}
      </div>
      <div className="tags-page-scroll">
        {any ? (
          sources.map((source) => (
            <SourceScope key={source.id} source={source}>
              <NotebookProperties name={sources.length > 1 ? source.name : ''} query={query} />
            </SourceScope>
          ))
        ) : (
          <div className="empty-state compact" data-testid="properties-empty">
            <span className="empty-icon" aria-hidden="true">
              <Icon name="list" size={28} />
            </span>
            <h3>No Properties Yet</h3>
            <p>Add a property to a note, under its title, and it shows here.</p>
          </div>
        )}
      </div>
    </section>
  );
}

/** Whether any notebook's notes have a property, or its schema names one. */
function useAnyProperties(sources: readonly GitSource[]): boolean {
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const offs = sources.map((source) => source.notes.subscribe(listener));
      return () => {
        for (const off of offs) off();
      };
    },
    [sources],
  );
  const read = () =>
    sources.some(
      (source) =>
        source.notes
          .list()
          .some((note) => isNoteKind(note.kind) && Object.keys(note.properties ?? {}).length > 0) ||
        Object.keys(source.workspace.getState().snapshot.propertySchema ?? {}).length > 0,
    );
  return useSyncExternalStore(subscribe, read, read);
}

/** One notebook's properties (the notebook in context): its table and actions. */
function NotebookProperties({ name, query }: { readonly name: string; readonly query: string }) {
  const notes = useNotes();
  const workspace = useWorkspace();
  const source = useSource();
  const list = useNoteList();
  const schema = useWorkspaceState().snapshot.propertySchema;
  // Notes only: no base, no plugin item.
  const live = useMemo(() => list.filter((entry) => isNoteKind(entry.kind)), [list]);
  const rows = useMemo(
    () =>
      propertyRows(
        live.map((entry) => entry.properties ?? {}),
        schema ?? {},
      ),
    [live, schema],
  );
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<PropertyRow | null>(null);
  // What a rename or delete did, with its Undo (B3), as a tag change's toast.
  const [done, setDone] = useState<TagDone | null>(null);
  const closeDone = useCallback(() => setDone(null), []);
  const [editing, setEditing] = useState<PropertyRow | null>(null);
  const [showing, setShowing] = useState<PropertyRow | null>(null);
  const key = query.trim().toLowerCase();
  const shown = key ? rows.filter((row) => row.name.toLowerCase().includes(key)) : rows;

  const failed = (what: string) => (error: unknown) =>
    showToast({
      text: `Couldn’t ${what}: ${error instanceof Error ? error.message : String(error)}`,
      tone: 'error',
      testId: 'properties-error',
    });

  const retype = (row: PropertyRow, type: SettablePropertyType) => {
    const held = live.flatMap((entry) => {
      const value = entry.properties?.[row.name];
      return value === undefined ? [] : optionValuesOf(value);
    });
    workspace.setPropertySchemaEntry(
      row.name,
      isChoiceType(type) ? withOptions({ type, options: [...row.options] }, held) : { type },
    );
    void bestEffort(workspace.flush());
    showToast({ text: `${row.name} is ${PROPERTY_TYPE_NAMES[type]} in every note.` });
  };

  /** The types and options of `names` as they are, for an Undo to put back. */
  const schemaOf = (...names: string[]) =>
    Object.fromEntries(names.map((each) => [each, schema?.[each] ?? null]));
  const putSchema = (entries: Record<string, PropertySchemaEntry | null>) => {
    for (const [each, entry] of Object.entries(entries))
      workspace.setPropertySchemaEntry(each, entry);
    void bestEffort(workspace.flush());
  };

  const rename = async (row: PropertyRow, to: string) => {
    const before = schemaOf(row.name, to);
    const done = await notes.renameProperty(row.name, to);
    const entry = schema?.[row.name];
    if (entry) {
      if (!schema?.[to]) workspace.setPropertySchemaEntry(to, entry);
      workspace.setPropertySchemaEntry(row.name, null);
      void bestEffort(workspace.flush());
    }
    setRenaming(null);
    setDone({
      text: renamedText(row.name, to, done.notes.length, done.bases.length, done.kept.length),
      undo: async () => {
        const undone = await done.undo();
        putSchema(before);
        return undone;
      },
    });
  };

  const remove = async (row: PropertyRow) => {
    const before = schemaOf(row.name);
    const done = await notes.deleteProperty(row.name);
    if (schema?.[row.name]) {
      workspace.setPropertySchemaEntry(row.name, null);
      void bestEffort(workspace.flush());
    }
    setDeleting(null);
    setDone({
      text: `Deleted ${row.name} from ${notesText(done.notes.length)}.`,
      undo: async () => {
        const undone = await done.undo();
        putSchema(before);
        return undone;
      },
    });
  };

  const count = `${key ? `${shown.length} of ` : ''}${counted(rows.length, 'Property', 'Properties')}`;
  return (
    <section className="tags-page-notebook" data-testid="properties-notebook">
      <div className="tags-page-notebook-head">
        {name ? (
          <h3 className="tags-page-notebook-name">
            <Icon name="notebook" size={16} />
            {name}
          </h3>
        ) : null}
        <span className="muted tags-page-count" data-testid="properties-count">
          {count}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="muted tags-page-none">No properties in this notebook yet.</p>
      ) : shown.length === 0 ? (
        <p className="muted tags-page-none">No property matches “{query.trim()}”.</p>
      ) : (
        <div
          className="tags-table props-table"
          role="table"
          aria-label={name ? `Properties in ${name}` : 'Properties'}
        >
          <div className="tags-row props-row tags-head" role="row">
            <span role="columnheader">Property</span>
            <span role="columnheader">Type</span>
            <span role="columnheader" className="tags-count-cell">
              Notes
            </span>
            <span role="columnheader">Options</span>
            <span role="columnheader">
              <span className="sr-only">Actions</span>
            </span>
          </div>
          {shown.map((row) => (
            <div
              key={row.name}
              className="tags-row props-row"
              role="row"
              data-testid="property-row"
              data-property={row.name}
            >
              <span role="cell" className="props-name">
                {renaming === row.name ? (
                  <RenameField
                    from={row.name}
                    taken={rows.map((each) => each.name)}
                    onCancel={() => setRenaming(null)}
                    onRename={(to) => void rename(row, to).catch(failed(`rename ${row.name}`))}
                  />
                ) : (
                  <span data-user-text="">{row.name}</span>
                )}
              </span>
              <span role="cell">
                <Select
                  size="small"
                  variant="quiet"
                  aria-label={`${row.name}: Type`}
                  data-event="properties.type"
                  data-testid="property-type"
                  value={row.type === 'other' ? '' : row.type}
                  onChange={(event) => retype(row, event.target.value as SettablePropertyType)}
                >
                  {row.type === 'other' ? <option value="">Other</option> : null}
                  {PROPERTY_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {PROPERTY_TYPE_NAMES[type]}
                    </option>
                  ))}
                </Select>
              </span>
              <span role="cell" className="tags-count-cell">
                <button
                  type="button"
                  className="tags-count"
                  data-event="properties.notes"
                  data-ui="item"
                  data-testid="property-notes"
                  aria-label={`Show ${notesText(row.notes)} with ${row.name}`}
                  disabled={row.notes === 0}
                  onClick={() => setShowing(row)}
                >
                  {row.notes}
                </button>
              </span>
              <span role="cell" className="props-options">
                {row.options.length > 0 ? (
                  <span className="bx-chips">
                    {row.options.slice(0, 6).map((option) => (
                      <OptionChip key={option.value} value={option.value} options={row.options} />
                    ))}
                    {row.options.length > 6 ? (
                      <span className="muted">+{row.options.length - 6}</span>
                    ) : null}
                  </span>
                ) : null}
                {isChoiceType(row.type) ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-ui="item"
                    data-event="properties.edit-options"
                    onClick={() => setEditing(row)}
                  >
                    Edit Options…
                  </button>
                ) : null}
              </span>
              <span role="cell" className="props-actions">
                <button
                  type="button"
                  className="icon-btn"
                  data-ui="item"
                  data-event="properties.rename"
                  aria-label={`Rename ${row.name}…`}
                  data-tip="Rename…"
                  onClick={() => setRenaming(row.name)}
                >
                  <Icon name="pencil" size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  data-ui="item"
                  data-event="properties.delete"
                  aria-label={`Delete ${row.name}…`}
                  data-tip="Delete…"
                  onClick={() => setDeleting(row)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          testId="properties-delete-dialog"
          onCancel={() => setDeleting(null)}
          onSubmit={() => void remove(deleting).catch(failed(`delete ${deleting.name}`))}
        >
          <p>
            Removes {deleting.name} and its value from {notesText(deleting.notes)}, Trash included.
            The notes stay.
          </p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn"
              data-ui="dismiss"
              data-event="properties.delete.cancel"
              onClick={() => setDeleting(null)}
              autoFocus
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn danger-fill"
              data-ui="submit"
              data-event="properties.delete.confirm"
            >
              Delete Property
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
      {editing ? (
        <EditOptionsDialog
          name={editing.name}
          notebook={source?.name ?? 'This Notebook'}
          options={editing.options}
          uses={usesOf(live, editing.name)}
          onCancel={() => setEditing(null)}
          onSave={({ options, renames, deleted }) => {
            const row = editing;
            setEditing(null);
            workspace.setPropertySchemaEntry(row.name, {
              type: row.type as SettablePropertyType,
              options,
            });
            void bestEffort(workspace.flush());
            if (Object.keys(renames).length === 0 && deleted.size === 0) return;
            notes
              .changeOptions(row.name, renames, deleted)
              .catch(failed(`change every note’s ${row.name}`));
          }}
        />
      ) : null}
      {showing ? (
        <ConfirmDialog
          title={`Notes with ${showing.name}`}
          testId="properties-notes-dialog"
          onCancel={() => setShowing(null)}
          onSubmit={() => setShowing(null)}
        >
          <NotesWith name={showing.name} notes={live} onOpened={() => setShowing(null)} />
          <div className="confirm-actions">
            <button
              type="submit"
              className="btn"
              data-ui="submit"
              data-event="properties.notes.close"
              autoFocus
            >
              Close
            </button>
          </div>
        </ConfirmDialog>
      ) : null}
      <TagDoneToast kind="property" done={done} onClose={closeDone} />
    </section>
  );
}

/** The notes that have a property, as links. */
function NotesWith({
  name,
  notes,
  onOpened,
}: {
  readonly name: string;
  readonly notes: readonly NoteListEntry[];
  readonly onOpened: () => void;
}) {
  const having = useMemo(
    () => notes.filter((entry) => entry.properties?.[name] !== undefined),
    [notes, name],
  );
  const { drawn, end } = useGrowingList(having.length, name);
  return (
    <div className="props-notes">
      <ul>
        {having.slice(0, drawn).map((entry) => (
          <li key={entry.id}>
            <a
              href={notePath(entry.id)}
              data-event="properties.notes.open"
              data-ui="item"
              onClick={(event) => {
                onOpened();
                linkHandler(notePath(entry.id))(event);
              }}
            >
              {displayTitle(entry.title)}
            </a>
          </li>
        ))}
      </ul>
      {end}
    </div>
  );
}

/** How many notes hold each of a property's options, for Edit Options…. */
function usesOf(
  live: readonly { readonly properties?: Readonly<Record<string, unknown>> }[],
  name: string,
): Record<string, number> {
  const uses: Record<string, number> = {};
  for (const entry of live) {
    const held = entry.properties?.[name];
    if (held === undefined) continue;
    for (const each of new Set(optionValuesOf(held as never))) uses[each] = (uses[each] ?? 0) + 1;
  }
  return uses;
}

/** A property's name as a field: Enter renames, Escape or leaving it unchanged cancels. */
function RenameField({
  from,
  taken,
  onRename,
  onCancel,
}: {
  readonly from: string;
  readonly taken: readonly string[];
  readonly onRename: (to: string) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState(from);
  const clean = name.trim();
  const problem = clean === from ? null : propertyNameProblem(clean);
  // Renaming into a property that exists merges the two (B4); Undo puts them back.
  const merges = !problem && clean !== from && taken.includes(clean);
  return (
    <span className="props-rename">
      <input
        className="input"
        aria-label={`Rename ${from}`}
        data-testid="property-rename"
        value={name}
        autoFocus
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (clean === from || clean === '') onCancel();
            else if (!problem) onRename(clean);
          }
        }}
        onBlur={() => {
          if (clean === from || clean === '') onCancel();
        }}
      />
      <button
        type="button"
        className="icon-btn"
        data-event="properties.rename.cancel"
        data-ui="dismiss"
        aria-label="Cancel"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onCancel}
      >
        <Icon name="close" size={14} />
      </button>
      {problem ? (
        <span className="pm-problem" role="alert">
          {problem}
        </span>
      ) : merges ? (
        <span className="props-note t-help" data-testid="property-rename-merges">
          {`${clean} exists already: renaming merges the two.`}
        </span>
      ) : null}
    </span>
  );
}
