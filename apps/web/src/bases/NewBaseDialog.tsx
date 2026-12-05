/**
 * Guided New Base (PEN-274): New Base's four steps, each one optional. Notes (a folder, from the
 * first run's Pick Folder tree; a tag; or every note), Properties (the ones those notes have),
 * Layout (Table, Board or Cards, and its lanes or pictures) and Name, with a summary of the base.
 * Make Base makes it as chosen (core's `guidedBase`, as Android's sheet does); Skip and Make a
 * Blank Base makes New Base's blank one (PEN-27, B2). The dialog is one height on every step, and
 * its step scrolls inside it.
 */
import {
  type GuidedLayout,
  type GuidedPicture,
  type GuidedSource,
  defaultPicture,
  folderNoteCounts,
  GUIDED_LAYOUTS,
  GUIDED_SCOPES,
  guidedBase,
  guidedFiles,
  guidedLayoutWords,
  guidedName,
  guidedProperties,
  guidedSourceWords,
  guidedTags,
  laneChoices,
  laneValues,
} from '@penmoss/core/bases';
import { ulid } from '@penmoss/core/ids';
import { folderPath } from '@penmoss/core/workspace';
import { Select } from '@penmoss/ui/controls/Select';
import { Icon, type IconName } from '@penmoss/ui/icons';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTrackedDialog } from '../analytics/dialog';
import { useNotes } from '../notes/hooks';
import { newBase } from '../notes/new-base';
import { DialogClose } from '../shell/DialogClose';
import { ModalOverlay } from '../shell/ModalOverlay';
import { Segmented } from '../shell/Segmented';
import { useSource } from '../sources/hooks';
import {
  ancestors,
  folderFilter,
  folderTreeShape,
  parents,
  treeRows,
} from '../sources/folder-tree';
import { FolderRow, FolderTreeBar, type FolderTreeIds } from '../sources/FolderTreeRows';
import { useWorkspace, useWorkspaceState } from '../workspace/hooks';
import { useBaseFiles } from './query';
import '../sources/sources.css';
import './new-base.css';

const STEPS = ['Notes', 'Properties', 'Layout', 'Name'] as const;

/** The Notes step's tree: the first run's Pick Folder, with its own ids (FolderTreeRows.tsx). */
const IDS: FolderTreeIds = {
  choose: 'base.new.folder',
  toggle: 'base.new.folder.toggle',
  open: 'base.new.folder.open',
  clearFilter: 'base.new.folder.clear-filter',
  expandAll: 'base.new.folder.expand-all',
  testId: 'new-base-folder',
};

const LAYOUT_ICONS: Readonly<Record<GuidedLayout, IconName>> = {
  table: 'base',
  kanban: 'board',
  cards: 'cards',
};

type Scope = GuidedSource['kind'];

const notesWord = (count: number) => `${count} ${count === 1 ? 'note' : 'notes'}`;

/** A picture choice as the Picture From select's value: `none`, `first`, or `p:<property>`. */
const pictureValue = (picture: GuidedPicture) =>
  typeof picture === 'string' ? picture : `p:${picture.property}`;
const pictureOf = (value: string): GuidedPicture =>
  value === 'none' || value === 'first' ? value : { property: value.slice(2) };

export function NewBaseDialog({
  folderId,
  onClose,
}: {
  /** Where New Base was chosen: the folder the base goes in (null: the top level). */
  folderId: string | null;
  onClose: (restoreFocus?: boolean) => void;
}) {
  const id = useId();
  const tracked = useTrackedDialog('newBase');
  const notes = useNotes();
  const workspace = useWorkspace();
  const notebook = useSource();
  const { snapshot } = useWorkspaceState();
  const files = useBaseFiles();
  const schema = useMemo(() => snapshot.propertySchema ?? {}, [snapshot.propertySchema]);

  // The notebook's folders by path, and the tree the first run's Pick Folder draws of them.
  const paths = useMemo(
    () =>
      snapshot.folders
        .map((folder) => folderPath(snapshot.folders, folder.id) ?? '')
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [snapshot.folders],
  );
  const shape = useMemo(
    () =>
      folderTreeShape(
        {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            ...paths.map((path) => ({ path, notebook: null })),
          ],
        },
        [],
      ),
    [paths],
  );
  const counts = useMemo(() => folderNoteCounts(files), [files]);
  const tags = useMemo(() => guidedTags(files), [files]);
  const goesIn = folderId === null ? null : folderPath(snapshot.folders, folderId);

  const [step, setStep] = useState(0);
  const [scope, setScope] = useState<Scope>(goesIn ? 'folder' : 'every');
  const [path, setPath] = useState(goesIn ?? '');
  const [tag, setTag] = useState('');
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const [layout, setLayout] = useState<GuidedLayout>('table');
  const [lanes, setLanes] = useState<string | null>(null);
  const [picture, setPicture] = useState<GuidedPicture | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(goesIn ? [goesIn, ...ancestors(goesIn)] : []),
  );
  const [query, setQuery] = useState('');

  // The choices so far, with every default filled in.
  const chosenPath = paths.includes(path) ? path : '';
  const chosenTag = tags.some((each) => each.tag === tag) ? tag : '';
  const source = useMemo((): GuidedSource | null => {
    if (scope === 'every') return { kind: 'every' };
    if (scope === 'folder') return chosenPath ? { kind: 'folder', path: chosenPath } : null;
    return chosenTag ? { kind: 'tag', tag: chosenTag } : null;
  }, [scope, chosenPath, chosenTag]);
  const matched = useMemo(() => (source ? guidedFiles(files, source) : []), [files, source]);
  const properties = useMemo(() => guidedProperties(matched, schema), [matched, schema]);
  const shown = properties.filter((each) => !off.has(each.id)).map((each) => each.id);
  const lanesChoices = laneChoices(properties);
  const lanesFrom =
    lanes && lanesChoices.some((each) => each.id === lanes) ? lanes : lanesChoices[0]!.id;
  const pictureFrom = picture ?? defaultPicture(matched, properties);
  const fallbackName = source ? guidedName(source) : 'Untitled Base';
  const baseName = name ?? fallbackName;
  const choice = {
    source: source ?? { kind: 'every' as const },
    properties: shown,
    layout,
    lanes: lanesFrom,
    picture: pictureFrom,
  };

  /** A new set of notes: the steps after it start again from what those notes have. */
  const fresh = () => {
    setOff(new Set());
    setLanes(null);
    setPicture(null);
    setName(null);
  };
  const make = () => {
    tracked.done();
    onClose(false);
    newBase(notes, workspace, folderId, {
      base: guidedBase(choice, ulid()),
      title: baseName.trim() || fallbackName,
    });
  };
  const makeBlank = () => {
    tracked.done();
    onClose(false);
    newBase(notes, workspace, folderId);
  };

  // Opened from a menu that has gone, focus would stay on the page and Escape would miss the
  // dialog: it takes focus itself (no field, so a phone's keyboard stays down).
  const dialogRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => dialogRef.current?.focus({ preventScroll: true }), []);

  return (
    <ModalOverlay
      testId="new-base-dialog"
      className="new-base-dlg"
      labelledBy={`${id}-h`}
      dialogRef={dialogRef}
      dialogProps={{ tabIndex: -1 }}
      onClose={() => onClose()}
      onEscape={() => onClose()}
      closeOnScrim={false}
    >
      <header className="dlg-title">
        <h2 id={`${id}-h`}>New Base</h2>
        <DialogClose label="Close New Base" onClose={() => onClose()} />
      </header>
      <ol className="nb-steps" aria-label="Steps">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className="nb-step"
            aria-current={index === step ? 'step' : undefined}
            data-done={index < step || undefined}
          >
            <button
              type="button"
              className="nb-step-btn"
              data-ui="item"
              data-event="base.new.step"
              data-testid={`new-base-step-${index + 1}`}
              disabled={index >= step}
              onClick={() => setStep(index)}
            >
              <span className="nb-n" aria-hidden="true">
                {index < step ? <Icon name="check" size={12} /> : index + 1}
              </span>
              {label}
            </button>
          </li>
        ))}
      </ol>

      <div className="nb-body" data-testid="new-base-body">
        {step === 0 ? (
          <>
            <Segmented<Scope>
              name={`${id}-scope`}
              label="Notes"
              value={scope}
              event="base.new.scope"
              testId="new-base-scope"
              options={GUIDED_SCOPES.map(({ kind, label }) => ({
                value: kind,
                label,
                testId: `new-base-scope-${kind}`,
              }))}
              onChange={(value) => {
                setScope(value);
                fresh();
              }}
            />
            {scope === 'folder' ? (
              <FolderStep
                shape={shape}
                open={open}
                setOpen={setOpen}
                query={query}
                setQuery={setQuery}
                chosen={chosenPath}
                counts={counts}
                notebookName={notebook?.name ?? 'This Notebook'}
                onChoose={(next) => {
                  setPath(next);
                  fresh();
                }}
              />
            ) : scope === 'tag' ? (
              tags.length === 0 ? (
                <p className="nb-empty">No note has a tag yet.</p>
              ) : (
                <div className="nb-list" role="radiogroup" aria-label="Tags">
                  {tags.map((each) => (
                    <label key={each.tag} className="nb-li" data-testid="new-base-tag">
                      <input
                        type="radio"
                        name={`${id}-tag`}
                        checked={chosenTag === each.tag}
                        data-event="base.new.tag"
                        onChange={() => {
                          setTag(each.tag);
                          fresh();
                        }}
                      />
                      <span className="nb-grow">#{each.tag}</span>
                      <span className="t-meta muted">{notesWord(each.count)}</span>
                    </label>
                  ))}
                </div>
              )
            ) : null}
            {source ? (
              <p className="nb-note" role="status" data-testid="new-base-matches">
                <span className="chip">{notesWord(matched.length)}</span>{' '}
                {scope === 'every'
                  ? 'in this notebook. New notes join it as you make them.'
                  : scope === 'folder'
                    ? 'match now. New notes in the folder join it as you make them.'
                    : 'match now. New notes with the tag join it as you make them.'}
              </p>
            ) : null}
          </>
        ) : null}

        {step === 1 ? (
          <div className="nb-list" role="group" aria-label="Properties">
            <label className="nb-li" data-held="">
              <input
                type="checkbox"
                checked
                disabled
                data-untracked="always shown, never a choice"
              />
              <span className="nb-grow">Name</span>
              <span className="nb-kind">File Fact</span>
              <span className="t-meta muted">Always shown</span>
            </label>
            {properties.map((each) => (
              <label key={each.id} className="nb-li" data-testid="new-base-property">
                <input
                  type="checkbox"
                  checked={!off.has(each.id)}
                  data-event="base.new.property"
                  onChange={(event) => {
                    const next = new Set(off);
                    if (event.target.checked) next.delete(each.id);
                    else next.add(each.id);
                    setOff(next);
                  }}
                />
                <span className="nb-grow" data-user-text="">
                  {each.id}
                </span>
                <span className="nb-kind">{each.kind}</span>
                <span className="t-meta muted">
                  {each.count} of {notesWord(matched.length)}
                </span>
              </label>
            ))}
            {properties.length === 0 ? (
              <p className="nb-empty">These notes have no properties yet.</p>
            ) : null}
          </div>
        ) : null}

        {step === 2 ? (
          <>
            <div className="nb-layouts" role="group" aria-label="Layout">
              {GUIDED_LAYOUTS.map((each) => (
                <button
                  key={each.type}
                  type="button"
                  className="nb-layout"
                  data-ui="option"
                  aria-pressed={layout === each.type}
                  data-event="base.new.layout"
                  data-testid={`new-base-layout-${each.type}`}
                  onClick={() => setLayout(each.type)}
                >
                  <Icon name={LAYOUT_ICONS[each.type]} size={20} />
                  <span className="t-row-label">{each.label}</span>
                  <span className="t-help muted">{each.help}</span>
                </button>
              ))}
            </div>
            {layout === 'kanban' ? (
              <label className="settings-field nb-field">
                <span>Lanes From</span>
                <Select
                  data-event="base.new.lanes"
                  data-testid="new-base-lanes"
                  value={lanesFrom}
                  onChange={(event) => setLanes(event.target.value)}
                >
                  {lanesChoices.map((each) => {
                    const values = laneValues(matched, each.id, schema);
                    const listed =
                      values.length > 4 ? `${values.slice(0, 4).join(', ')}, …` : values.join(', ');
                    return (
                      <option key={each.id} value={each.id}>
                        {listed ? `${each.label} (${listed})` : each.label}
                      </option>
                    );
                  })}
                </Select>
              </label>
            ) : null}
            {layout === 'cards' ? (
              <label className="settings-field nb-field">
                <span>Picture From</span>
                <Select
                  data-event="base.new.picture"
                  data-testid="new-base-picture"
                  value={pictureValue(pictureFrom)}
                  onChange={(event) => setPicture(pictureOf(event.target.value))}
                >
                  <option value="none">None</option>
                  <option value="first">The Note’s First Picture</option>
                  {properties.map((each) => (
                    <option key={each.id} value={`p:${each.id}`}>
                      Property: {each.id}
                    </option>
                  ))}
                </Select>
                <span className="t-help muted">
                  A property that holds a picture, or a link to one.
                </span>
              </label>
            ) : null}
          </>
        ) : null}

        {step === 3 ? (
          <>
            <label className="settings-field nb-field">
              <span>Name</span>
              <input
                className="input"
                value={baseName}
                spellCheck={false}
                autoFocus
                // The name it suggests is selected, so typing replaces it, as a rename's is.
                onFocus={(event) => event.currentTarget.select()}
                data-testid="new-base-name"
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    make();
                  }
                }}
              />
            </label>
            <dl className="nb-summary" aria-label="Your Base" data-testid="new-base-summary">
              <dt>Notes</dt>
              <dd>{guidedSourceWords(choice.source, matched.length)}</dd>
              <dt>Shows</dt>
              <dd>{['Name', ...shown].join(', ')}</dd>
              <dt>First View</dt>
              <dd>{guidedLayoutWords(choice)}</dd>
              <dt>Goes In</dt>
              <dd>{goesIn ?? `${notebook?.name ?? 'This Notebook'} (Top Level)`}</dd>
            </dl>
          </>
        ) : null}
      </div>

      <footer className="nb-foot">
        <button
          type="button"
          className="btn quiet nb-skip"
          data-ui="submit"
          data-event="base.new.blank"
          data-testid="new-base-blank"
          onClick={makeBlank}
        >
          Skip and Make a Blank Base
        </button>
        <span className="grow" />
        {step > 0 ? (
          <button
            type="button"
            className="btn"
            data-ui="item"
            data-event="base.new.back"
            data-testid="new-base-back"
            onClick={() => setStep(step - 1)}
          >
            Back
          </button>
        ) : null}
        {step < STEPS.length - 1 ? (
          <button
            type="button"
            className="btn primary"
            data-ui="item"
            data-event="base.new.next"
            data-testid="new-base-next"
            disabled={source === null}
            onClick={() => setStep(step + 1)}
          >
            Next
          </button>
        ) : (
          <button
            type="button"
            className="btn primary"
            data-ui="submit"
            data-event="base.new.make"
            data-testid="new-base-make"
            onClick={make}
          >
            Make Base
          </button>
        )}
      </footer>
    </ModalOverlay>
  );
}

/** In a Folder: the first run's Pick Folder tree, each folder with how many notes it holds. */
function FolderStep({
  shape,
  open,
  setOpen,
  query,
  setQuery,
  chosen,
  counts,
  notebookName,
  onChoose,
}: {
  shape: ReturnType<typeof folderTreeShape>;
  open: ReadonlySet<string>;
  setOpen: (open: ReadonlySet<string>) => void;
  query: string;
  setQuery: (query: string) => void;
  chosen: string;
  counts: ReadonlyMap<string, number>;
  notebookName: string;
  onChoose: (path: string) => void;
}) {
  const id = useId();
  const { matches, shown } = folderFilter(shape, query, false);
  const rows = treeRows(shape, open, shown);
  const line = new Set(chosen ? [...ancestors(chosen), chosen] : []);
  const anyOpen = open.size > 0;
  if (shape.all.length === 0) {
    return <p className="nb-empty">This notebook has no folders yet.</p>;
  }
  return (
    <>
      <FolderTreeBar
        ids={IDS}
        query={query}
        onQuery={setQuery}
        anyOpen={anyOpen}
        filtered={shown !== null}
        onAll={() => setOpen(anyOpen ? new Set() : parents(shape))}
      />
      <div
        className="fr-ftree nb-tree"
        role="radiogroup"
        aria-label={`Folders in ${notebookName}`}
        data-testid="new-base-folder-tree"
      >
        {rows.map(({ path, depth }) => {
          const kids = shape.children.get(path)?.length ?? 0;
          const expanded = kids === 0 ? null : shown !== null || open.has(path);
          return (
            <FolderRow
              key={path}
              ids={IDS}
              radio={`${id}-folder`}
              path={path}
              guides={Array.from({ length: depth }, () => line.has(path))}
              chosen={chosen === path}
              onLine={line.has(path)}
              dim={query.trim() !== '' && !matches.has(path)}
              count={expanded === false ? kids : null}
              detail={notesWord(counts.get(path) ?? 0)}
              expanded={expanded}
              query={query.trim()}
              onToggle={() => {
                if (shown !== null) return;
                const next = new Set(open);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                setOpen(next);
              }}
              onChoose={() => onChoose(path)}
            />
          );
        })}
        {shown !== null && rows.length === 0 ? (
          <div className="fr-ftree-none" data-testid="new-base-folder-none">
            <strong>No Folder Matches “{query.trim()}”</strong>
          </div>
        ) : null}
      </div>
    </>
  );
}
