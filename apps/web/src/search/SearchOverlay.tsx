import { Icon } from '@penmoss/ui/icons';
import { tabIntentOf, type TabIntent } from '../commands/tab-intent';
import { DialogClose } from '../shell/DialogClose';
import { Select } from '@penmoss/ui/controls/Select';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { PickerField, PickerListbox } from '../shell/picker';
import { ModalOverlay } from '../shell/ModalOverlay';
import { usePickerList } from '../shell/picker-list';
import { useNoteList } from '../notes/hooks';
import { snippetParts } from '@penmoss/core/search';
import { displayTitle } from '../notes/list';
import { useSourcesState } from '../sources/hooks';
import { useWorkspaceState } from '../workspace/hooks';
import {
  APP_SEARCH_MODE,
  NO_FILTERS,
  browsable,
  type SearchFilters,
  type SearchHit,
  type SearchOutcome,
} from './service';
import type { Searcher } from './sources';
import {
  ALL_NOTEBOOKS_FOLDERS,
  folderGroups,
  folderOptions,
  folderScopes,
  notebookTags,
  tagOptions,
  type FilterNotebook,
} from './filter-options';
import type { Source } from '../sources/registry';
import type { TagSearch } from './show-tag';
import { useBookmarks } from '../notes/quick-access';
import {
  findBookmark,
  flatBookmarks,
  MAX_BOOKMARK_NAME,
  newBookmarkId,
  type Bookmark,
  type SavedSearchFilters,
} from '@penmoss/core/quick-access';
import { useTrackedDialog } from '../analytics/dialog';
import { useTypedLength } from '../analytics/typed';
import { counted, listDate } from '@penmoss/core/words';
import { KeyChip } from '../notes/KeyChip';

/** This device's words answer each keystroke at once (A111); Enter answers without waiting. */
const TYPING_MS = 60;
/**
 * Meaning's hybrid answer replaces the words after a pause in typing, or on Enter (A1156): the
 * Mac's embedding service embeds the query (100–300 ms, T76), so not on every keystroke.
 */
const PAUSE_MS = 500;
const DAY_MS = 86_400_000;

const DATE_RANGES: ReadonlyArray<{ readonly label: string; readonly days: number | null }> = [
  { label: 'Any Time', days: null },
  { label: 'Past Day', days: 1 },
  { label: 'Past Week', days: 7 },
  { label: 'Past Month', days: 30 },
  { label: 'Past Year', days: 365 },
];

const NO_SOURCES: readonly Source[] = [];

/** A grouped folder's option value: its notebook and its id, so two notebooks' never meet. */
const groupedValue = (notebookId: string, folderId: string) =>
  JSON.stringify([notebookId, folderId]);

/**
 * Every open notebook's folders and tags, read again when any notebook's notes or folders
 * change, so a folder made while the dialog is open shows (PEN-71).
 */
function useFilterNotebooks(sources: readonly Source[]): FilterNotebook[] {
  const [revision, bump] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const offs = sources.flatMap((source) => [
      source.notes.subscribe(bump),
      source.workspace.subscribe(bump),
    ]);
    return () => {
      for (const off of offs) off();
    };
  }, [sources]);
  return useMemo(
    () =>
      sources.map((source) => ({
        id: source.id,
        name: source.name,
        folders: source.workspace.getState().snapshot.folders,
        tags: source.notes.list().map((note) => note.tags),
      })),
    // `revision` reads the notebooks again when one changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sources, revision],
  );
}
/** Bumped when any notebook's notes change. */
function useNotesChanges(sources: readonly Source[], list: unknown): number {
  const [revision, bump] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const offs = sources.map((source) => source.notes.subscribe(bump));
    return () => {
      for (const off of offs) off();
    };
  }, [sources]);
  // The notes in context are one of `sources`: their list, as this render has it, counts too.
  const [seen, setSeen] = useState(list);
  if (seen !== list) {
    setSeen(list);
    bump();
  }
  return revision;
}

function Marked({ text }: { text: string }) {
  return (
    <>
      {snippetParts(text).map((part, index) =>
        part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>,
      )}
    </>
  );
}

export interface SearchOverlayProps {
  /** One source's search, or every source's (T50, A826). */
  readonly service: Searcher;
  /** `where`: a new tab, behind (⌘↩) or in front (⇧⌘↩), PEN-140; else this one. */
  readonly onOpenNote: (id: string, heading: string | null, where?: TabIntent) => void;
  readonly onClose: () => void;
  /** A tag's notes: its Tag filter set, on its notebook, and no words (finding 9, #192 review). */
  readonly initial?: TagSearch | null;
}

/**
 * Search across every note (T22, T23): one search with folder, tag and date filters (T42, A571:
 * no type picker). Each notebook's full-text index on this device answers as the user types
 * (A111). A WAI-ARIA combobox like the palette: the input keeps focus, ↑/↓ move through results,
 * Enter opens one, Esc closes. With no words, a tag, folder or date filter lists every note it
 * passes, newest first (`browsable`): choosing a tag elsewhere opens it so.
 */
export function SearchOverlay({
  service,
  onOpenNote,
  onClose,
  initial = null,
}: SearchOverlayProps) {
  const tracked = useTrackedDialog('search');
  const list = useNoteList();
  const workspace = useWorkspaceState();
  const [query, setQuery] = useState(initial?.query ?? '');
  const mode = APP_SEARCH_MODE;
  const [filters, setFilters] = useState<SearchFilters>(() =>
    initial
      ? {
          ...NO_FILTERS,
          notebookId: initial.notebookId,
          tag: initial.tag,
          folderId: initial.folderId ?? null,
        }
      : NO_FILTERS,
  );
  /** Match Case (PEN-378): words and operator terms as cased. */
  const [matchCase, setMatchCase] = useState(initial?.matchCase === true);
  const bookmarks = useBookmarks();
  const saved = useMemo(
    () =>
      flatBookmarks(bookmarks.list).filter(
        (item): item is Extract<Bookmark, { kind: 'search' }> => item.kind === 'search',
      ),
    [bookmarks.list],
  );
  /** The search as a bookmark (PEN-370): its words and the filters a saved search keeps. */
  const asBookmark = (name?: string): Extract<Bookmark, { kind: 'search' }> => {
    const kept: { -readonly [K in keyof SavedSearchFilters]: SavedSearchFilters[K] } = {};
    if (filters.notebookId) kept.notebookId = filters.notebookId;
    if (filters.folderId) kept.folderId = filters.folderId;
    if (filters.tag) kept.tag = filters.tag;
    if (matchCase) kept.matchCase = true;
    return {
      kind: 'search',
      id: newBookmarkId('search'),
      name: name?.trim() || query.trim(),
      query: query.trim(),
      ...(Object.keys(kept).length > 0 ? { filters: kept } : {}),
    };
  };
  const savedAs = query.trim() ? findBookmark(bookmarks.list, asBookmark()) : null;
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  /** Save Search asks for a name (Ryan, PEN-378): the query is the name when none is typed. */
  const [naming, setNaming] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  /** Back to the search field once the name is put away. */
  const doneNaming = () => {
    setNaming(false);
    requestAnimationFrame(() => bar.current?.querySelector('input')?.focus());
  };
  const save = (name: string) => {
    doneNaming();
    setSaveNotice(
      bookmarks.add(asBookmark(name))
        ? 'Saved to Quick Access.'
        : 'Quick Access is full: remove a bookmark to save this search.',
    );
  };
  const [range, setRange] = useState(0);
  /**
   * The latest answer, with the request it answers (searching while that is not the current
   * one); `final` once it has answered it.
   */
  const [answer, setAnswer] = useState<{
    key: string;
    outcome: SearchOutcome;
    final: boolean;
  } | null>(null);
  /** The request Enter asked to be answered now (A111). */
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const answeredKey = useRef<string | null>(null);

  // With several notebooks, a Notebook filter first (Quanta feedback 3, item 2; A1127). Under
  // All Notebooks, Folder lists every notebook's folders grouped by notebook and Tag every
  // notebook's tags; with one chosen, that notebook's (PEN-71, A1290).
  const sourcesState = useSourcesState();
  const sources = sourcesState.all;
  const changes = useNotesChanges(sources, list);
  const several = sources.length > 1;
  const notebooks = useFilterNotebooks(several ? sources : NO_SOURCES);
  const notebook = notebooks.find((each) => each.id === filters.notebookId) ?? null;
  const grouped = several && !notebook;
  const folderRecords = notebook ? notebook.folders : workspace.snapshot.folders;
  const folders = useMemo(() => folderOptions(folderRecords), [folderRecords]);
  const groups = useMemo(() => (grouped ? folderGroups(notebooks) : []), [grouped, notebooks]);
  // One notebook chosen: All Folders of it, or of all notebooks.
  const scopes = folderScopes(several, notebook !== null);
  const ownTags = useMemo(() => tagOptions(list.map((note) => note.tags)), [list]);
  /** Tag's list with this notebook chosen (null: All Notebooks). */
  const tagsFor = (notebookId: string | null): string[] => {
    if (!several) return ownTags;
    const chosen = notebooks.find((each) => each.id === notebookId);
    return notebookTags(chosen ? [chosen] : notebooks);
  };
  const listedTags = useMemo(
    () => (several ? notebookTags(notebook ? [notebook] : notebooks) : ownTags),
    [several, notebook, notebooks, ownTags],
  );
  // The tag chosen stays an option while its notes load, or after its last note lost it.
  const tags =
    filters.tag && !listedTags.includes(filters.tag) ? [filters.tag, ...listedTags] : listedTags;
  /** Notebook changed: Folder to All Folders (or the folder picked), Tag to Any Tag if gone. */
  const chooseNotebook = (notebookId: string | null, folderId: string | null = null) => {
    const tag = filters.tag && tagsFor(notebookId).includes(filters.tag) ? filters.tag : null;
    setFilters({ ...filters, notebookId, folderId, tag });
  };

  // Notes changed: the index catches up before its next search.
  useEffect(() => service.invalidate(), [service, changes]);
  // Warm the index while the user types.
  useEffect(() => {
    service.refresh().catch((error: unknown) => {
      console.warn('[search] could not read this device’s notes', error);
    });
  }, [service]);

  /** No words, but a filter that lists notes on its own. */
  const browsing = !query.trim() && browsable(filters);
  const asking = Boolean(query.trim()) || browsing;
  const requestKey = JSON.stringify([query, mode, filters, matchCase]);
  useEffect(() => {
    if (!query.trim() && !browsable(filters)) return;
    const controller = new AbortController();
    const request = {
      input: query,
      mode,
      filters,
      matchCase,
      submitted: submitted === requestKey,
    };
    let final = false;
    const show = (outcome: SearchOutcome, done: boolean) => {
      if (controller.signal.aborted || final) return;
      final = done;
      setAnswer({ key: requestKey, outcome, final: done });
      // A later answer to the same request keeps the active result where the user moved it.
      if (answeredKey.current !== requestKey) setActive(0);
      answeredKey.current = requestKey;
    };
    const fail = (error: unknown) => {
      if (controller.signal.aborted) return;
      console.warn('[search] search failed', error);
      show({ source: 'device', hits: [], notice: 'Search failed. Try again.' }, true);
    };
    // While typing, the words at once: the answer itself without meaning, otherwise a preview.
    const typing = setTimeout(
      () => {
        service
          .typing(request)
          .then((outcome) => {
            if (outcome) show(outcome, !outcome.preview);
          })
          .catch(fail);
      },
      request.submitted ? 0 : TYPING_MS,
    );
    // On a pause, or at once after Enter: the hybrid answer, which replaces the preview.
    const pause = setTimeout(
      () => {
        if (final) return;
        service
          .search(request)
          .then((outcome) => show(outcome, true))
          .catch(fail);
      },
      request.submitted ? 0 : PAUSE_MS,
    );
    return () => {
      clearTimeout(typing);
      clearTimeout(pause);
      controller.abort();
    };
    // `changes`: notes changed while Search is open (a note just tagged, one synced in) are
    // found again, so a tag's notes stay whole without a keystroke.
  }, [service, query, mode, filters, matchCase, requestKey, submitted, changes]);

  const outcome = asking ? (answer?.outcome ?? null) : null;
  const answered = answer?.key === requestKey;
  const searching = asking && !(answered && answer.final);
  const hits = useMemo(() => outcome?.hits ?? [], [outcome]);
  const choose = (hit: SearchHit | undefined, where?: TabIntent) => {
    if (!hit) return;
    tracked.done();
    if (where) onOpenNote(hit.id, hit.heading, where);
    else onOpenNote(hit.id, hit.heading);
  };

  const picker = usePickerList({
    items: hits,
    active,
    setActive,
    // Answered: Enter opens; before the answer, it asks for one at once.
    onChoose: (index, event) => {
      if (answered && answer.final) choose(hits[index], tabIntentOf(event));
      else if (asking) setSubmitted(requestKey);
    },
    onClose,
    optionName: 'result',
  });
  const status = !asking
    ? saved.length > 0
      ? 'Type to search every note, or run a saved search.'
      : 'Type to search every note.'
    : searching && !outcome
      ? 'Searching…'
      : outcome && browsing
        ? `${counted(hits.length, 'note')}${filters.tag ? ` tagged #${filters.tag}` : ''}`
        : outcome
          ? `${hits.length === 0 ? 'No results' : counted(hits.length, 'result')}${
              outcome.preview ? '' : ' on this device'
            }`
          : '';

  return (
    <ModalOverlay
      testId="search"
      className="palette search"
      label="Search"
      onClose={onClose}
      onEscape={onClose}
    >
      <div className="dlg-search" ref={bar}>
        <span className="search-icon" aria-hidden="true">
          <Icon name="search" />
        </span>
        <PickerField
          dialog="search"
          picker={picker}
          type="search"
          aria-label="Search notes"
          placeholder="Search notes…  “phrase”  path:  tag:  [property]  /regex/"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSaveNotice(null);
          }}
        />
        <button
          type="button"
          className="search-bar-button search-match-case"
          data-ui="option"
          aria-pressed={matchCase}
          aria-label="Match Case"
          data-tip="Match Case"
          data-event="search.match-case"
          data-testid="search-match-case"
          onClick={() => setMatchCase(!matchCase)}
        >
          Aa
        </button>
        {query.trim() ? (
          <button
            type="button"
            className="search-bar-button search-save"
            data-ui="option"
            aria-pressed={savedAs !== null}
            data-event="search.save"
            data-testid="search-save"
            disabled={!bookmarks.canChange}
            onClick={() => {
              if (savedAs) {
                bookmarks.remove(savedAs.id);
                setSaveNotice('Removed from Quick Access.');
              } else {
                setSaveNotice(null);
                setNaming(true);
              }
            }}
          >
            {savedAs ? 'Saved' : 'Save Search…'}
          </button>
        ) : null}
        <DialogClose label="Close Search" onClose={onClose} />
      </div>
      {naming && query.trim() && !savedAs ? (
        <SaveSearchName query={query.trim()} onSave={save} onCancel={doneNaming} />
      ) : null}
      <div className="search-controls">
        {sources.length > 1 ? (
          <div className="search-filter">
            <Select
              size="small"
              aria-label="Notebook"
              data-event="search.filter.notebook"
              data-testid="search-notebook"
              value={filters.notebookId ?? ''}
              onChange={(event) => chooseNotebook(event.target.value || null)}
            >
              <option value="">All Notebooks</option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
        <div className="search-filter search-filter-folder">
          <Select
            size="small"
            aria-label="Folder"
            data-event="search.filter.folder"
            data-testid="search-folder"
            value={filters.folderId ?? ''}
            onChange={(event) => {
              const value = event.target.value;
              if (value === ALL_NOTEBOOKS_FOLDERS) {
                // All Folders (All Notebooks): Notebook back to All Notebooks.
                chooseNotebook(null);
              } else if (grouped && value) {
                // A folder from a notebook's group: Notebook switches to its notebook.
                const [notebookId, folderId] = JSON.parse(value) as [string, string];
                chooseNotebook(notebookId, folderId);
              } else {
                setFilters({ ...filters, folderId: value || null });
              }
            }}
          >
            {scopes.map((scope) => (
              <option key={scope.value} value={scope.value}>
                {scope.label}
              </option>
            ))}
            {grouped
              ? groups.map((group) => (
                  <optgroup key={group.notebookId} label={group.name}>
                    {group.folders.map((folder) => (
                      <option key={folder.id} value={groupedValue(group.notebookId, folder.id)}>
                        {folder.label}
                      </option>
                    ))}
                  </optgroup>
                ))
              : folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.label}
                  </option>
                ))}
          </Select>
        </div>
        <div className="search-filter">
          <Select
            size="small"
            aria-label="Tag"
            data-event="search.filter.tag"
            value={filters.tag ?? ''}
            onChange={(event) => setFilters({ ...filters, tag: event.target.value || null })}
          >
            <option value="">Any Tag</option>
            {tags.map((tag) => (
              <option key={tag} value={tag}>
                #{tag}
              </option>
            ))}
          </Select>
        </div>
        <div className="search-filter">
          <Select
            size="small"
            aria-label="Updated"
            data-event="search.filter.date"
            value={range}
            onChange={(event) => {
              const index = Number(event.target.value);
              setRange(index);
              const days = DATE_RANGES[index]?.days ?? null;
              setFilters({
                ...filters,
                updatedAfter: days === null ? null : Date.now() - days * DAY_MS,
              });
            }}
          >
            {DATE_RANGES.map((each, index) => (
              <option key={each.label} value={index}>
                {each.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="search-status" role="status" data-testid="search-status">
        {searching ? (
          <span className="spinner" aria-hidden="true" data-testid="search-spinner" />
        ) : null}
        <span>{status}</span>
        {outcome?.notice ? (
          <span className="search-notice" data-testid="search-notice">
            {outcome.notice}
          </span>
        ) : null}
        {saveNotice ? (
          <span className="search-notice" data-testid="search-save-notice">
            {saveNotice}
          </span>
        ) : null}
        {outcome?.wordsOnly && !outcome.notice ? (
          <span
            className="search-words-only"
            data-testid="search-words-only"
            data-tip={outcome.wordsOnly}
          >
            Words only
            <span className="sr-only">. {outcome.wordsOnly}</span>
          </span>
        ) : null}
      </div>
      <PickerListbox
        picker={picker}
        className="dlg-list search-results"
        label="Search results"
        busy={searching}
      >
        {hits.map((hit, index) => (
          <div
            key={hit.id}
            {...picker.optionProps(index)}
            className="opt search-hit"
            data-event="search.result"
            data-sources={hit.sources.join(' ')}
            data-note-id={hit.id}
            onClick={(event) => choose(hit, tabIntentOf(event))}
          >
            <span className="search-hit-title">
              {hit.key ? <KeyChip text={hit.key} /> : null}
              {hit.titleHighlighted ? (
                <Marked text={hit.titleHighlighted} />
              ) : (
                displayTitle(hit.title)
              )}
            </span>
            <span className="search-hit-meta">
              {hit.notebook ? (
                <span className="search-notebook" data-testid="search-hit-notebook">
                  {hit.notebook}
                </span>
              ) : null}
              {hit.heading ? <span className="search-heading">› {hit.heading}</span> : null}
              {hit.tags.map((tag) => (
                <span key={tag} className="tag-mini">
                  #{tag}
                </span>
              ))}
              {hit.updatedAt > 0 ? (
                <time dateTime={new Date(hit.updatedAt).toISOString()}>
                  {listDate(hit.updatedAt)}
                </time>
              ) : null}
              {/* Found by meaning alone (A1156): its words are not in the note. */}
              {hit.sources.includes('semantic') && !hit.sources.includes('full-text') ? (
                <span className="search-source" title="Found by meaning">
                  ≈
                </span>
              ) : null}
            </span>
            {hit.snippet ? (
              <span className="search-snippet">
                <Marked text={hit.snippet} />
              </span>
            ) : null}
          </div>
        ))}
      </PickerListbox>
      {!asking && saved.length > 0 ? (
        <div className="search-saved" data-testid="search-saved">
          <div className="grp-h">Saved Searches</div>
          {saved.map((item) => (
            <button
              key={item.id}
              type="button"
              className="opt search-saved-item"
              data-ui="item"
              data-event="search.saved"
              data-testid="search-saved-item"
              onClick={() => {
                setQuery(item.query);
                setMatchCase(item.filters?.matchCase === true);
                setFilters({
                  ...NO_FILTERS,
                  notebookId: item.filters?.notebookId ?? null,
                  folderId: item.filters?.folderId ?? null,
                  tag: item.filters?.tag ?? null,
                });
              }}
            >
              <Icon name="search" size={14} />
              <span className="ot" data-user-text="">
                {item.name}
              </span>
              {item.name !== item.query ? (
                <span className="os" data-user-text="">
                  {item.query}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      {/* The list's empty state, as the palette's (T39 pass 2); the status line counts. */}
      {asking && outcome && !searching && hits.length === 0 ? (
        <p className="dlg-empty" data-testid="search-empty">
          {browsing ? 'No notes match these filters' : `No notes match “${query.trim()}”`}
        </p>
      ) : null}
      <div className="dlg-foot" aria-hidden="true">
        <span className="keys">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
        </span>
        Navigate
        <span className="keys">
          <kbd>↵</kbd>
        </span>
        Open
        <span className="grow" />
        <span className="keys">
          <kbd>Esc</kbd>
        </span>
        Close
      </div>
    </ModalOverlay>
  );
}

/**
 * Save Search's name (Ryan, PEN-378): the query shows as the field's placeholder, and Save (or
 * Return) with nothing typed keeps it as the name. Escape puts the field away, not Search.
 */
function SaveSearchName({
  query,
  onSave,
  onCancel,
}: {
  readonly query: string;
  readonly onSave: (name: string) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const tracked = useTrackedDialog('saveSearch');
  const typed = useTypedLength('saveSearch', 'name', name);
  const keep = () => {
    tracked.done();
    onSave(name);
  };
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => field.current?.focus(), []);
  return (
    <div className="search-name" data-testid="search-name">
      <input
        ref={field}
        className="input search-name-field"
        aria-label="Search Name"
        placeholder={query}
        maxLength={MAX_BOOKMARK_NAME}
        value={name}
        data-testid="search-name-field"
        {...typed}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            keep();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <button
        type="button"
        className="btn"
        data-ui="dismiss"
        data-event="search.save.cancel"
        data-testid="search-name-cancel"
        onClick={onCancel}
      >
        Cancel
      </button>
      <button
        type="button"
        className="btn primary"
        data-ui="submit"
        data-event="search.save.confirm"
        data-testid="search-name-save"
        onClick={keep}
      >
        Save
      </button>
    </div>
  );
}
