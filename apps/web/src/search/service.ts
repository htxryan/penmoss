/**
 * Search for the app (T22, T23; T59, T77): a git notebook's index on this device answers by
 * words, ranking as A101 says. In the Mac app, search by meaning's service (T76) answers too:
 * hybrid fuses its hits with the words' (A1155), and semantic is meaning's alone. The words
 * answer at once while typing; the hybrid answer replaces them after a pause or on Enter
 * (A1156). Without meaning, hybrid says Words only and semantic says why it found nothing.
 *
 * The index (A119) is restored from its saved snapshot, or built from the local replica a slice
 * at a time, giving the page a turn between slices, once older records have their search
 * fields. It is then kept up to date from the notes' list metadata (only notes whose record
 * changed are read again) and saved a moment after it changes.
 */
import { aliasesOf, aliasHit, aliasSnippet } from '@penmoss/core/aliases';
import {
  HYBRID_DEPTH,
  fuseHybrid,
  matchesCase,
  matchesOperators,
  operatorSnippet,
  parseSearch,
  searchTyped,
  type NoteSection,
  type OperatorTarget,
  type ParsedSearch,
  type SearchMode,
} from '@penmoss/core/search';
import { tagMatches } from '@penmoss/core/tags';
import { folderPaths, folderSubtree, type FolderRecord } from '@penmoss/core/workspace';
import type { NoteText } from '../store';
import type { NoteMeta, NoteRecord } from '@penmoss/model/record';
import {
  LOCAL_INDEX_FORMAT,
  LocalSearchIndex,
  type LocalIndexPart,
  type LocalSearchDocument,
  type SliceOptions,
} from '@penmoss/model/local-index';
import type { RegistryEntry } from '@penmoss/model/workspace';
import type { NoteListEntry } from '../notes';
import { MEANING_ELSEWHERE, sectionsOfRecord, type NotebookMeaning } from './meaning';

export { type SearchMode } from '@penmoss/core/search';

/**
 * The app always searches Hybrid (T42, #104 item 2, A571), with no picker: by meaning too in the
 * Mac app (T77), by words elsewhere.
 */
export const APP_SEARCH_MODE: SearchMode = 'hybrid';

export interface SearchFilters {
  /** One git notebook of several (Quanta feedback 3, item 2; A1127); null: all of them. */
  readonly notebookId?: string | null;
  /** A folder, with its subfolders. */
  readonly folderId: string | null;
  /** A tag, with the tags nested under it. */
  readonly tag: string | null;
  /** Updated at or after this time (epoch ms). */
  readonly updatedAfter: number | null;
}

export const NO_FILTERS: SearchFilters = {
  notebookId: null,
  folderId: null,
  tag: null,
  updatedAfter: null,
};

/**
 * A search with no words: it lists the notes its filters or operators pass (`browsable`), or
 * nothing. `path:Projects task-todo:` has no words but lists notes (PEN-378).
 */
function isBlank(input: string): boolean {
  return parseSearch(input).words.trim() === '';
}

/** Whether the query asks anything of a note beyond its words (PEN-378). */
const operatorsIn = (parsed: ParsedSearch, matchCase: boolean) =>
  parsed.operators.length > 0 || matchCase;

/**
 * Whether a search with no words lists notes: when a tag, folder or date narrows them (finding 9
 * of Ryan's review of #192). The notebook alone does not: Search lists no whole notebook.
 */
export function browsable(filters: SearchFilters): boolean {
  return filters.tag !== null || filters.folderId !== null || filters.updatedAfter !== null;
}

export interface SearchHit {
  readonly id: string;
  readonly key?: string;
  readonly title: string;
  /** Matched words between U+0002 and U+0003. */
  readonly titleHighlighted: string;
  readonly snippet: string;
  /** The section meaning matched, to open the note there (null: found by words alone). */
  readonly heading: string | null;
  readonly tags: readonly string[];
  readonly updatedAt: number;
  readonly sources: ReadonlyArray<'full-text' | 'semantic'>;
  /** The notebook it is in, when the search spans several sources (T50, A826). */
  readonly notebook?: string;
}

export interface SearchOutcome {
  /** This device's index. */
  readonly source: 'device';
  readonly hits: readonly SearchHit[];
  /** Why the results are not what the mode asked for (semantic search), or a failure. */
  readonly notice: string | null;
  /** Hybrid answered by words alone, and why: shown quietly as "Words only" (A571). */
  readonly wordsOnly?: string;
  /** The words' first answer, which the hybrid answer replaces (A1156). */
  readonly preview?: boolean;
}

export interface SearchRequest {
  readonly input: string;
  readonly mode: SearchMode;
  readonly filters: SearchFilters;
  readonly limit?: number;
  /** Enter: the last word is finished, whatever it looks like. */
  readonly submitted?: boolean;
  /** Match Case (PEN-378): words and operator terms match as cased. */
  readonly matchCase?: boolean;
}

/** The local replica as search reads it (NoteStore implements it). */
export interface SearchStore {
  listMeta(): Promise<NoteMeta[]>;
  /** Every note's text, or only these notes'. */
  listTexts?(noteIds?: readonly string[]): Promise<NoteText[]>;
  get(noteId: string): Promise<NoteRecord | undefined>;
  /** Saved values (the offline index's snapshot, A119). */
  getState?(key: string): Promise<unknown>;
  setState?(key: string, value: unknown): Promise<void>;
}

export interface SearchDeps {
  readonly store: () => Promise<SearchStore>;
  /** The folder tree and registry, from the local WorkspaceDoc replica. */
  readonly workspace: () => { readonly folders: FolderRecord[]; readonly notes: RegistryEntry[] };
  /** Keys in the notes store that are not notes. */
  readonly reserved?: ReadonlySet<string>;
  /** Awaited between slices of building or restoring the offline index (default: a timeout). */
  readonly yieldToPage?: () => Promise<void>;
  /** Notes per slice when building the offline index. */
  readonly indexSlice?: number;
  /** How long after a change the offline index is saved. */
  readonly saveDelayMs?: number;
  /**
   * The notes' list as the sidebar shows it, live: an open note's new tags are in it before its
   * stored record has them. A search with no words lists from it (finding 9); without it, from
   * the index.
   */
  readonly list?: () => readonly NoteListEntry[];
  /** Search by meaning for this notebook, in the Mac app (T77). */
  readonly meaning?: NotebookMeaning;
  /** A note's heading sections for meaning (default: from its record's Yjs document). */
  readonly sectionsOf?: (record: NoteRecord) => NoteSection[];
}

/**
 * Where the offline index is saved (the notes store's state, A119): this entry says which set of
 * parts is whole, each part under `searchIndex:<set>:<n>`. A save writes the other set, then this.
 */
const SEARCH_INDEX_KEY = 'searchIndex';
interface SavedIndex {
  readonly format: number;
  readonly set: 0 | 1;
  readonly parts: number;
}
const partKey = (set: 0 | 1, n: number) => `${SEARCH_INDEX_KEY}:${set}:${n}`;
const SAVE_DELAY_MS = 5_000;
/**
 * How many notes change before the index is saved again: one in fifty, and at least this many.
 * The next start reads what changed since, so saving a big notebook's whole index after each edit
 * only cost time.
 */
const SAVE_AFTER = 25;
/** With more notes changed than this, they are read together. */
const READ_TOGETHER = 20;
const READ_PART = 200;

const DEFAULT_LIMIT = 30;

/** What the filters read of a note: an index document or a list entry. */
type Listed = Pick<LocalSearchDocument, 'id' | 'title' | 'tags' | 'updatedAt'> & {
  readonly excerpt?: string;
};

function documentOf(text: NoteText): LocalSearchDocument {
  return {
    id: text.noteId,
    title: text.title,
    body: text.text,
    tags: text.tags,
    headings: text.headings,
    ...(text.tasks?.length ? { tasks: text.tasks } : {}),
    updatedAt: text.updatedAt,
    ...(text.linksVersion !== undefined ? { readAt: text.linksVersion } : {}),
  };
}

function documentOfRecord(record: NoteRecord): LocalSearchDocument {
  return {
    id: record.noteId,
    title: record.title ?? '',
    body: record.text,
    tags: record.tags ?? [],
    headings: record.headings ?? '',
    ...(record.tasks?.length ? { tasks: record.tasks } : {}),
    updatedAt: record.updatedAt,
    ...(record.linksVersion !== undefined ? { readAt: record.linksVersion } : {}),
  };
}

export class SearchService {
  private index: LocalSearchIndex | null = null;
  /** Each indexed note's record time, to find what changed. */
  private readonly indexed = new Map<string, number>();
  private refreshing: Promise<void> | null = null;
  private stale = true;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Notes indexed or dropped since the index was last saved; null: never saved. */
  private unsaved: number | null = null;
  private saved: SavedIndex | null = null;

  constructor(private readonly deps: SearchDeps) {
    deps.meaning?.attach({
      versions: async () => {
        await this.refresh();
        return this.indexed;
      },
      note: async (id) => {
        const record = await (await deps.store()).get(id);
        if (!record || record.deleted) return null;
        return {
          title: record.title ?? '',
          sections: (deps.sectionsOf ?? sectionsOfRecord)(record),
        };
      },
    });
  }

  /**
   * The search is let go: its meaning stops, and with `forget` (the notebook was removed) the
   * service forgets the notebook (A1373).
   */
  close(forget = true): void {
    this.deps.meaning?.close(forget);
  }

  /** Notes changed: the offline index catches up before its next search, and meaning after. */
  invalidate(): void {
    this.stale = true;
    this.deps.meaning?.schedule();
  }

  /** A search that uses meaning is about to be typed: its model, at rest, is made ready (A2060). */
  wake(): void {
    this.deps.meaning?.wake();
  }

  /** Builds or updates the offline index (search calls it; opening search warms it). */
  async refresh(): Promise<void> {
    if (!this.stale && this.index) return;
    // One in flight began before the change that made this stale, so what it indexed (and the
    // versions meaning is sent) would miss it (PEN-182's CI): one that begins now follows it.
    // Not until nothing changes: during a first sync something always does, and a search waits.
    if (this.refreshing) {
      await this.refreshing;
      if (!this.stale && this.index) return;
    }
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    await this.refreshing;
  }

  /**
   * Every indexed note's title and text, up to date, for what else looks through them (A2053).
   * Null while there is no index yet, or it is being read in: that can take a while.
   */
  texts(): Promise<{ noteId: string; title: string; text: string }[]> | null {
    if (!this.index || this.refreshing) return null;
    return this.refresh().then(() =>
      Array.from(this.index!.documents(), ({ id, title, body }) => ({
        noteId: id,
        title,
        text: body,
      })),
    );
  }

  /**
   * The answer while typing (A111, A1156): the words at once. With meaning to come it is a
   * preview the hybrid answer replaces; without, it is the answer. Null for semantic search.
   */
  async typing(request: SearchRequest): Promise<SearchOutcome | null> {
    if (isBlank(request.input)) return this.search(request);
    if (request.mode === 'semantic') return null;
    if (request.mode === 'hybrid' && this.deps.meaning?.ready()) {
      return { source: 'device', hits: await this.local(request), notice: null, preview: true };
    }
    return this.search(request);
  }

  async search(request: SearchRequest): Promise<SearchOutcome> {
    const parsed = parseSearch(request.input);
    const problem = parsed.problems[0] ?? null;
    if (isBlank(request.input)) {
      return { source: 'device', hits: await this.browse(request), notice: problem };
    }
    if (request.mode === 'full-text') {
      return { source: 'device', hits: await this.local(request), notice: problem };
    }
    await this.refresh();
    const meaning = this.deps.meaning ?? null;
    const filter = this.requestFilter(request, parsed);
    const answer = await meaning?.search(parsed.words, {
      limit: HYBRID_DEPTH,
      ...(filter ? { ids: [...this.indexed.keys()].filter((id) => this.passes(id, filter)) } : {}),
    });
    if (!meaning || !answer) {
      const why = meaning?.unavailable() ?? MEANING_ELSEWHERE;
      if (request.mode === 'semantic') return { source: 'device', hits: [], notice: why.semantic };
      return {
        source: 'device',
        hits: await this.local(request),
        notice: problem,
        wordsOnly: why.wordsOnly,
      };
    }
    const limit = request.limit ?? DEFAULT_LIMIT;
    const index = this.index!;
    const keyById = new Map(
      (this.deps.list?.() ?? []).flatMap((entry) => (entry.key ? [[entry.id, entry.key]] : [])),
    );
    const byMeaning = (hit: (typeof answer.hits)[number]): SearchHit | null => {
      const doc = index.get(hit.id);
      if (!doc) return null;
      const key = keyById.get(doc.id);
      return {
        id: doc.id,
        ...(key ? { key } : {}),
        title: doc.title,
        titleHighlighted: doc.title,
        snippet: hit.preview,
        heading: hit.heading,
        tags: doc.tags,
        updatedAt: doc.updatedAt,
        sources: ['semantic'],
      };
    };
    let hits: SearchHit[];
    if (request.mode === 'semantic') {
      hits = answer.hits.flatMap((hit) => byMeaning(hit) ?? []);
    } else {
      const words = await this.local({ ...request, limit: HYBRID_DEPTH });
      hits = fuseHybrid(words, answer.hits, answer.floor).flatMap(({ text, meaning: found }) => {
        if (!text) return found ? (byMeaning(found) ?? []) : [];
        return found
          ? { ...text, heading: found.heading, sources: ['full-text', 'semantic'] as const }
          : text;
      });
    }
    return {
      source: 'device',
      hits: hits.slice(0, limit),
      notice: problem ?? meaning.coverage(),
    };
  }

  /** Full-text search on this device only. */
  async local(request: SearchRequest): Promise<SearchHit[]> {
    await this.refresh();
    const index = this.index!;
    const parsed = parseSearch(request.input);
    if (parsed.words.trim() === '') return this.browse(request);
    const filter = this.requestFilter(request, parsed);
    const limit = request.limit ?? DEFAULT_LIMIT;
    const listed = this.deps.list?.() ?? [];
    const keyById = new Map(listed.flatMap((entry) => (entry.key ? [[entry.id, entry.key]] : [])));
    const qUpper = parsed.words.trim().toUpperCase();
    const keyHits: SearchHit[] = [];
    const passes = (note: NoteListEntry) => {
      if (!filter) return true;
      const doc = index.get(note.id);
      return doc ? filter(doc) : filter(note);
    };
    if (qUpper && /^[A-Z][A-Z0-9-]*$/.test(qUpper)) {
      for (const note of listed) {
        if (!note.key || note.kind === 'base') continue;
        if (note.key !== qUpper && !note.key.startsWith(qUpper)) continue;
        if (!passes(note)) continue;
        keyHits.push({
          id: note.id,
          key: note.key,
          title: note.title,
          titleHighlighted: note.title,
          snippet: note.excerpt ?? '',
          heading: null,
          tags: note.tags,
          updatedAt: note.updatedAt,
          sources: ['full-text'],
        });
      }
      keyHits.sort((a, b) =>
        a.key === qUpper ? -1 : b.key === qUpper ? 1 : b.updatedAt - a.updatedAt,
      );
    }
    // A note found by one of its other names (PEN-365): after the keys, before the words.
    const seen = new Set(keyHits.map((hit) => hit.id));
    const aliasHits: SearchHit[] = [];
    for (const note of listed) {
      if (seen.has(note.id) || note.kind === 'base') continue;
      const alias = aliasHit(aliasesOf(note.properties), parsed.words);
      if (!alias || !passes(note)) continue;
      seen.add(note.id);
      aliasHits.push({
        id: note.id,
        ...(note.key ? { key: note.key } : {}),
        title: note.title,
        titleHighlighted: note.title,
        snippet: aliasSnippet(alias),
        heading: null,
        tags: note.tags,
        updatedAt: note.updatedAt,
        sources: ['full-text'],
      });
    }
    const textHits: SearchHit[] = searchTyped(parsed.words, (query) =>
      index.search(query, {
        limit,
        // "moss" finds "Penmoss" too (Quanta feedback 3, item 3; A1126).
        infix: true,
        ...(filter ? { filter } : {}),
      }),
    )
      .filter((hit) => !seen.has(hit.id))
      .map((hit) => {
        const key = keyById.get(hit.id);
        const doc = index.get(hit.id);
        const shown =
          doc && parsed.operators.length > 0
            ? operatorSnippet(parsed.operators, this.targetOf(doc), {
                matchCase: request.matchCase === true,
              })
            : null;
        return {
          ...hit,
          ...(shown ? { snippet: shown } : {}),
          ...(key ? { key } : {}),
          heading: null,
          sources: ['full-text'] as const,
        };
      });
    return [...keyHits, ...aliasHits, ...textHits].slice(0, limit);
  }

  /**
   * No words, only filters (Ryan's review of #192, finding 9: a tag opens Search with its Tag
   * filter): every note passing them, newest first, by any mode. Nothing without a filter.
   */
  private async browse(request: SearchRequest): Promise<SearchHit[]> {
    const parsed = parseSearch(request.input);
    const matchCase = request.matchCase === true;
    if (operatorsIn(parsed, matchCase)) return this.browseOperators(request, parsed);
    if (!browsable(request.filters)) return [];
    const filter = this.filterOf(request.filters);
    let notes: Iterable<Listed>;
    if (this.deps.list) {
      const reserved = this.deps.reserved ?? new Set<string>();
      notes = this.deps.list().filter((entry) => !reserved.has(entry.id) && entry.kind !== 'base');
    } else {
      await this.refresh();
      notes = this.index!.documents();
    }
    const hits: SearchHit[] = [];
    for (const note of notes) {
      if (filter && !filter(note)) continue;
      const key = 'key' in note && typeof note.key === 'string' ? note.key : undefined;
      hits.push({
        id: note.id,
        ...(key ? { key } : {}),
        title: note.title,
        titleHighlighted: note.title,
        snippet: note.excerpt ?? '',
        heading: null,
        tags: note.tags,
        updatedAt: note.updatedAt,
        sources: ['full-text'],
      });
    }
    hits.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return request.limit === undefined ? hits : hits.slice(0, request.limit);
  }

  /**
   * Operators and no words (PEN-378): every indexed note passing them and the filters, newest
   * first, each with the line an operator found as its snippet.
   */
  private async browseOperators(
    request: SearchRequest,
    parsed: ParsedSearch,
  ): Promise<SearchHit[]> {
    await this.refresh();
    const filter = this.requestFilter(request, parsed);
    const keyById = new Map(
      (this.deps.list?.() ?? []).flatMap((entry) => (entry.key ? [[entry.id, entry.key]] : [])),
    );
    const hits: SearchHit[] = [];
    for (const doc of this.index!.documents()) {
      if (filter && !filter(doc)) continue;
      const key = keyById.get(doc.id);
      const shown = operatorSnippet(parsed.operators, this.targetOf(doc), {
        matchCase: request.matchCase === true,
      });
      hits.push({
        id: doc.id,
        ...(key ? { key } : {}),
        title: doc.title,
        titleHighlighted: doc.title,
        snippet: shown ?? doc.body.replace(/\s+/g, ' ').trim().slice(0, 200),
        heading: null,
        tags: doc.tags,
        updatedAt: doc.updatedAt,
        sources: ['full-text'],
      });
    }
    hits.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return request.limit === undefined ? hits : hits.slice(0, request.limit);
  }

  /** What the operators read of an indexed note: its folder path and properties too. */
  private targetOf(doc: LocalSearchDocument): OperatorTarget {
    const place = this.places();
    return {
      title: doc.title,
      folderPath: place.pathOf(doc.id),
      tags: doc.tags,
      properties: place.propertiesOf(doc.id),
      body: doc.body,
      headings: doc.headings,
      tasks: doc.tasks ?? [],
    };
  }

  /** Each note's folder path and properties, read once per state of the workspace and list. */
  private placeCache: {
    readonly workspace: ReturnType<SearchDeps['workspace']>;
    readonly list: readonly NoteListEntry[] | undefined;
    readonly pathOf: (id: string) => string;
    readonly propertiesOf: (id: string) => NoteListEntry['properties'];
  } | null = null;

  private places() {
    const workspace = this.deps.workspace();
    const list = this.deps.list?.();
    const cached = this.placeCache;
    if (cached && cached.workspace === workspace && cached.list === list) return cached;
    const folderOf = new Map(workspace.notes.map((note) => [note.id, note.folderId]));
    const folderPathOf = folderPaths(workspace.folders);
    const pathOf = (id: string): string => folderPathOf(folderOf.get(id) ?? '') ?? '';
    const properties = new Map((list ?? []).map((entry) => [entry.id, entry.properties]));
    this.placeCache = { workspace, list, pathOf, propertiesOf: (id) => properties.get(id) };
    return this.placeCache;
  }

  /** The request's filters and operators together, or null when nothing is filtered. */
  private requestFilter(
    request: SearchRequest,
    parsed: ParsedSearch,
  ): ((doc: Listed) => boolean) | null {
    const filters = this.filterOf(request.filters);
    const matchCase = request.matchCase === true;
    if (!operatorsIn(parsed, matchCase)) return filters;
    return (doc) => {
      if (filters && !filters(doc)) return false;
      const indexed = 'body' in doc ? (doc as LocalSearchDocument) : this.index?.get(doc.id);
      if (!indexed) return false;
      const target = this.targetOf(indexed);
      if (!matchesOperators(parsed.operators, target, { matchCase })) return false;
      return !matchCase || matchesCase(parsed.words, target);
    };
  }

  /** Whether an indexed note passes `filter`. */
  private passes(id: string, filter: (doc: LocalSearchDocument) => boolean): boolean {
    const doc = this.index?.get(id);
    return doc !== undefined && filter(doc);
  }

  /** The folder, tag and date filters, or null when nothing is filtered. */
  private filterOf(filters: SearchFilters): ((doc: Listed) => boolean) | null {
    const { folderId, tag, updatedAfter } = filters;
    let inFolder: Set<string> | null = null;
    if (folderId) {
      const workspace = this.deps.workspace();
      const folders = folderSubtree(workspace.folders, folderId);
      inFolder = new Set(
        workspace.notes
          .filter((note) => note.folderId !== null && folders.has(note.folderId))
          .map((note) => note.id),
      );
    }
    if (!inFolder && !tag && updatedAfter === null) return null;
    return (doc) =>
      (!inFolder || inFolder.has(doc.id)) &&
      (!tag || doc.tags.some((each) => tagMatches(each, tag))) &&
      (updatedAfter === null || doc.updatedAt >= updatedAfter);
  }

  private async doRefresh(): Promise<void> {
    this.stale = false;
    const store = await this.deps.store();
    const reserved = this.deps.reserved ?? new Set<string>();
    const slices: SliceOptions = {
      ...(this.deps.yieldToPage ? { yield: this.deps.yieldToPage } : {}),
      ...(this.deps.indexSlice ? { slice: this.deps.indexSlice } : {}),
    };
    let changed = 0;
    if (!this.index) {
      const restored = await this.restore(store, slices);
      if (restored) {
        for (const doc of restored.documents()) this.indexed.set(doc.id, doc.updatedAt);
        this.index = restored;
      } else {
        const index = new LocalSearchIndex();
        const texts = (await store.listTexts?.()) ?? [];
        const docs = texts
          .filter((text) => !text.deleted && text.kind !== 'base' && !reserved.has(text.noteId))
          .map(documentOf);
        await index.addAll(docs, slices);
        for (const doc of docs) this.indexed.set(doc.id, doc.updatedAt);
        this.index = index;
        if (store.listTexts) {
          this.scheduleSave(store, docs.length);
          return;
        }
      }
    }
    const index = this.index;
    const metas = await store.listMeta();
    const present = new Set<string>();
    const drop = (id: string) => {
      if (!this.indexed.has(id) && !index.has(id)) return;
      index.remove(id);
      this.indexed.delete(id);
      changed++;
    };
    const due: string[] = [];
    for (const meta of metas) {
      if (reserved.has(meta.noteId)) continue;
      // A base is no note to find (PEN-27): it leaves the index like a deleted one.
      if (meta.deleted || meta.kind === 'base') {
        drop(meta.noteId);
        continue;
      }
      // Indexed as it is, and not from a record filled in since (its text read again).
      if (
        this.indexed.get(meta.noteId) === meta.updatedAt &&
        index.get(meta.noteId)?.readAt === meta.linksVersion
      ) {
        present.add(meta.noteId);
        continue;
      }
      due.push(meta.noteId);
    }
    const take = (id: string, doc: LocalSearchDocument | null) => {
      // Listed but its record is gone or deleted: it leaves the index too.
      if (!doc) return drop(id);
      present.add(id);
      index.add(doc);
      this.indexed.set(id, doc.updatedAt);
      changed++;
    };
    if (store.listTexts && due.length > READ_TOGETHER) {
      for (let from = 0; from < due.length; from += READ_PART) {
        const ids = due.slice(from, from + READ_PART);
        const texts = new Map((await store.listTexts(ids)).map((text) => [text.noteId, text]));
        for (const id of ids) {
          const text = texts.get(id);
          take(id, text && !text.deleted ? documentOf(text) : null);
        }
        await (this.deps.yieldToPage?.() ?? nextTurn());
      }
    } else {
      for (const id of due) {
        const record = await store.get(id);
        take(id, record && !record.deleted ? documentOfRecord(record) : null);
      }
    }
    for (const id of [...this.indexed.keys()]) if (!present.has(id)) drop(id);
    if (changed > 0) this.scheduleSave(store, changed);
  }

  /** The index as last saved, or null: none, another format's, or not whole. */
  private async restore(
    store: SearchStore,
    slices: SliceOptions,
  ): Promise<LocalSearchIndex | null> {
    const saved = (await store.getState?.(SEARCH_INDEX_KEY)) as Partial<SavedIndex> | undefined;
    if (saved?.format !== LOCAL_INDEX_FORMAT || !saved.parts || saved.set === undefined) {
      return null;
    }
    const { set, parts } = saved;
    const read = async function* () {
      for (let n = 0; n < parts; n++) {
        yield (await store.getState!(partKey(set, n))) as LocalIndexPart | undefined;
      }
    };
    const index = await LocalSearchIndex.restore(read(), slices);
    if (index) {
      this.saved = { format: LOCAL_INDEX_FORMAT, set, parts };
      this.unsaved = 0;
    }
    return index;
  }

  /**
   * Saves the offline index a moment after enough of it changed (`SAVE_AFTER`), so a burst of
   * changes saves once.
   */
  private scheduleSave(store: SearchStore, changed: number): void {
    if (!store.setState) return;
    if (this.unsaved !== null) {
      this.unsaved += changed;
      if (this.unsaved < Math.max(SAVE_AFTER, this.indexed.size / 50)) return;
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save(store).catch((error: unknown) => {
        console.warn('[search] could not save the offline index', error);
      });
    }, this.deps.saveDelayMs ?? SAVE_DELAY_MS);
  }

  /** Writes the index a part at a time, giving the page a turn between them. */
  private async save(store: SearchStore): Promise<void> {
    const index = this.index;
    if (!index || !store.setState) return;
    const version = index.version;
    const before = this.saved;
    const set = before?.set === 0 ? 1 : 0;
    let parts = 0;
    for (const part of index.parts()) {
      // Changed since the first part: these would not agree. It is saved once it settles.
      if (index.version !== version) return this.scheduleSave(store, this.unsaved ?? 0);
      await store.setState(partKey(set, parts++), part);
      await (this.deps.yieldToPage?.() ?? nextTurn());
    }
    if (index.version !== version) return this.scheduleSave(store, this.unsaved ?? 0);
    this.saved = { format: LOCAL_INDEX_FORMAT, set, parts };
    this.unsaved = 0;
    await store.setState(SEARCH_INDEX_KEY, this.saved);
    if (before) {
      for (let n = 0; n < before.parts; n++) {
        await store.setState(partKey(before.set, n), undefined);
      }
    }
  }
}

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
