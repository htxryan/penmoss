/**
 * Search in a git notebook on this device (A101, A1156): by words over the offline index, and by
 * meaning when the caller gives an embedder, a cache and an index. Backlinks read the same index
 * for the notes that name a title without linking it.
 */
import { aliasesOf, aliasHit, aliasSnippet } from '@penmoss/core/aliases';
import {
  HYBRID_DEPTH,
  coverageNotice,
  fuseHybrid,
  matchesCase,
  matchesOperators,
  operatorSnippet,
  parseQuery,
  parseSearch,
  searchTyped,
  type SearchQuery,
  type OperatorTarget,
  type MeaningCoverage,
  type MeaningHit,
  type MeaningIndex,
  type MeaningNote,
} from '@penmoss/core/search';
import { linksTo, outsideLinks } from '@penmoss/core/links';
import { tagMatches } from '@penmoss/core/tags';
import { mentionPattern } from '@penmoss/core/whole-word';
import { folderPath, folderSubtree, type FolderRecord } from '@penmoss/core/workspace';
import { LocalSearchIndex, type LocalSearchDocument } from '@penmoss/model/local-index';
import { isPluginKind } from '@penmoss/model/plugin-kind';
import { LocalError, type NoteCatalog, type NoteInfo } from './catalog';
import { bestEffort } from '@penmoss/core/best-effort';

/** Search by meaning for this notebook (A1156): its own index, over a shared cache. */
export interface LocalMeaning {
  readonly index: MeaningIndex;
  /**
   * How long one search may embed chunks the cache lacks (ms). 0 reads the cache only: the
   * lease holder indexes, everyone else embeds just the query and this budget (A1157).
   */
  readonly budgetMs?: number;
  /** Records the keys this notebook uses, so a compaction elsewhere keeps them (PEN-134). */
  readonly claim?: (keys: ReadonlySet<string>) => Promise<void>;
}

/** One search result, as `GET /api/search` gives it. */
interface LocalSearchResult {
  readonly id: string;
  readonly key?: string;
  readonly title: string;
  readonly titleHighlighted: string;
  readonly snippet: string;
  /** The heading of the note's best chunk (meaning only); a hit opens the note there. */
  readonly heading: string | null;
  readonly tags: string[];
  /** The note's description, when it has one (A1656): what it is about, in a sentence or two. */
  readonly description?: string;
  readonly kind: string;
  readonly updatedAt: number;
  /** How the note was found: by its words, by meaning, or both. */
  readonly sources: Array<'full-text' | 'semantic'>;
}

export interface LocalSearchAnswer {
  readonly mode: 'full-text' | 'hybrid' | 'semantic';
  readonly results: LocalSearchResult[];
  /** With meaning: how many of the notes have vectors (A1156). */
  readonly coverage?: MeaningCoverage;
  readonly notice?: string;
}

/** What `search` takes. */
export interface LocalSearchInput {
  readonly q: string;
  readonly mode?: string;
  readonly limit?: number;
  readonly tag?: string | null;
  readonly folderId?: string | null;
  readonly after?: number | null;
  readonly before?: number | null;
  /** Words and operator terms match as cased (PEN-378). */
  readonly matchCase?: boolean;
  /** Every match, not a page of them: the graph's Filter and colour groups (PEN-379). */
  readonly every?: boolean;
  /**
   * Someone is typing it, so it finds what the Mac's Search does: the last word may be half typed,
   * and a word is found inside a longer one (A1126). Agents and the CLI send whole words.
   */
  readonly typing?: boolean;
}

/** One note linking to another, by heading and embed, as `backlinks` lists it. */
interface LocalBacklink {
  id: string;
  key?: string;
  title: string;
  description?: string;
  updatedAt: number;
  heading: string | null;
  embed: boolean;
  count: number;
}

/** The most notes a search of filters alone lists. */
const BROWSE_LIMIT = 200;

/** What hybrid says without meaning (A843), and what meaning says while it is indexing. */
const WORDS_ONLY_NOTICE = 'A git notebook searches words only: these are keyword results.';
export { coverageNotice };

/** `{ description }` when there is one, so results without one stay as they were. */
const described = (description: string | null | undefined) => (description ? { description } : {});

/** How long `warm` works before it lets other calls in. */
const WARM_SLICE_MS = 12;

/** What `warm` takes. */
export interface WarmOptions {
  readonly pause: () => Promise<void>;
  readonly stopped: () => boolean;
  readonly now?: () => number;
}

export class LocalSearch {
  private readonly index = new LocalSearchIndex();
  private readonly indexed = new Map<string, number>();
  private readonly aliases = new Map<string, readonly string[]>();
  private meaning: LocalMeaning | null = null;

  constructor(private readonly notes: NoteCatalog) {}

  /** Brings the word index up to the live notes' revisions. */
  private refresh(): void {
    // Plugin items too, by their files' words (PEN-296 T5); bases have no words of their own.
    const liveList = this.notes.live({ items: true });
    let matched = 0;
    for (const note of liveList) {
      if (this.indexed.has(note.id)) matched += 1;
      this.take(note);
    }
    if (matched < this.indexed.size) {
      const liveIds = new Set(liveList.map((note) => note.id));
      for (const id of [...this.indexed.keys()]) {
        if (!liveIds.has(id)) {
          this.index.remove(id);
          this.indexed.delete(id);
          this.aliases.delete(id);
        }
      }
    }
  }

  /** Indexes a note as it is now, unless it is already. */
  private take(note: NoteInfo): void {
    if (this.indexed.get(note.id) === note.rev) return;
    const doc: LocalSearchDocument = {
      id: note.id,
      title: note.title,
      body: note.key ? `${note.key}\n${note.text}` : note.text,
      tags: note.tags,
      headings: note.headings,
      ...(note.tasks.length ? { tasks: note.tasks } : {}),
      updatedAt: note.updatedAt,
    };
    // Replaces what was indexed for it.
    this.index.add(doc);
    this.indexed.set(note.id, note.rev);
    const otherNames = isPluginKind(note.kind) ? [] : aliasesOf(note.properties);
    if (otherNames.length > 0) this.aliases.set(note.id, otherNames);
    else this.aliases.delete(note.id);
  }

  /**
   * Reads and indexes the notes ahead of the first search, awaiting `pause` between slices, until
   * it is done (true) or `stopped`. A search meanwhile does the rest itself, and puts right what
   * changed or went since (`refresh`).
   */
  async warm(options: WarmOptions): Promise<boolean> {
    const now = options.now ?? (() => performance.now());
    let began = now();
    for (const { id, folderId } of this.notes.entries()) {
      if (now() - began >= WARM_SLICE_MS) {
        await options.pause();
        if (options.stopped()) return false;
        began = now();
      }
      const note = this.notes.describe(id, folderId);
      if (note && !note.deleted && note.kind !== 'base') this.take(note);
    }
    return true;
  }

  useMeaning(meaning: LocalMeaning | null): void {
    this.meaning = meaning;
  }

  meaningNotes(): MeaningNote[] {
    return this.notes.live().map((note) => ({
      id: note.id,
      version: note.rev,
      title: note.title,
      sections: note.sections,
    }));
  }

  async search(input: LocalSearchInput): Promise<LocalSearchAnswer> {
    const mode = input.mode ?? 'hybrid';
    const meaning = this.meaning;
    if (mode === 'semantic' && !meaning) {
      throw new LocalError(
        422,
        'semantic_unavailable',
        'Semantic search is not set up here (on a Mac: Settings → Semantic Search in the app, or penmoss models fetch): search with mode full-text or hybrid',
      );
    }
    if (mode !== 'hybrid' && mode !== 'full-text' && mode !== 'semantic') {
      throw new LocalError(400, 'invalid_request', 'mode must be hybrid, full-text or semantic');
    }
    const parsed = parseSearch(input.q);
    const matchCase = input.matchCase === true;
    const query = parsed.words.trim();
    const operated = parsed.operators.length > 0 || matchCase;
    // Someone at Search with only its filters set: every note passing them, as the Mac lists them.
    const browsing =
      input.typing === true && !query && Boolean(input.tag || input.folderId || input.after);
    if (!query && !operated && !browsing) {
      throw new LocalError(400, 'invalid_request', parsed.problems[0] ?? 'q must not be empty');
    }
    const problem = parsed.problems.length > 0 ? { notice: parsed.problems.join(' ') } : {};
    this.refresh();
    let inFolder: Set<string> | null = null;
    if (input.folderId) {
      if (!this.notes.folder(input.folderId))
        throw new LocalError(422, 'folder_not_found', 'No such folder');
      const folders = folderSubtree(this.notes.folders(), input.folderId);
      inFolder = new Set(
        this.notes
          .live({ items: true })
          .filter((note) => note.folderId !== null && folders.has(note.folderId))
          .map((note) => note.id),
      );
    }
    const tag = input.tag ?? null;
    const paths = new Map<string, string>();
    let folders: FolderRecord[] | null = null;
    const target = (note: NoteInfo): OperatorTarget => {
      let path = '';
      if (note.folderId !== null) {
        folders ??= this.notes.folders();
        path = paths.get(note.folderId) ?? folderPath(folders, note.folderId) ?? '';
        paths.set(note.folderId, path);
      }
      return {
        title: note.title,
        folderPath: path,
        tags: note.tags,
        properties: note.properties,
        body: note.text,
        headings: note.headings,
        tasks: note.tasks,
      };
    };
    const operatorsPass = (id: string) => {
      if (!operated) return true;
      const note = this.notes.cached(id);
      if (!note) return false;
      const read = target(note);
      return (
        matchesOperators(parsed.operators, read, { matchCase }) &&
        (!matchCase || matchesCase(query, read))
      );
    };
    const accepts = (id: string, tags: readonly string[], updatedAt: number) =>
      (!inFolder || inFolder.has(id)) &&
      (!tag || tags.some((each) => tagMatches(each, tag))) &&
      (input.after == null || updatedAt > input.after) &&
      (input.before == null || updatedAt < input.before) &&
      operatorsPass(id);
    const limit = input.every
      ? Infinity
      : Math.min(Math.max(input.limit ?? 10, 1), browsing ? BROWSE_LIMIT : 50);
    const shownLine = (id: string): { snippet: string } | Record<string, never> => {
      if (parsed.operators.length === 0) return {};
      const note = this.notes.cached(id);
      const line = note ? operatorSnippet(parsed.operators, target(note), { matchCase }) : null;
      return line ? { snippet: line } : {};
    };
    const brief = (note: NoteInfo, snippet: string): LocalSearchResult => ({
      id: note.id,
      ...(note.key ? { key: note.key } : {}),
      title: note.title,
      titleHighlighted: note.title,
      snippet,
      heading: null,
      tags: [...note.tags],
      ...described(note.agentDescription),
      kind: note.kind,
      updatedAt: note.updatedAt,
      sources: ['full-text'],
    });
    // Operators or filters and no words (PEN-378): every note passing, newest first.
    if (!query) {
      const results = this.notes
        .live({ items: input.typing === true })
        .filter((note) => accepts(note.id, note.tags, note.updatedAt))
        .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map((note) => {
          const line = operatorSnippet(parsed.operators, target(note), { matchCase });
          return brief(note, line ?? note.excerpt);
        });
      return { mode: 'full-text', results, ...problem };
    }
    // A note found by one of its other names comes first (PEN-365).
    const byAlias: LocalSearchResult[] = [];
    if (mode !== 'semantic' && this.aliases.size > 0) {
      for (const [id, names] of this.aliases) {
        const alias = aliasHit(names, query);
        if (!alias) continue;
        const note = this.notes.cached(id);
        if (!note || note.deleted || !accepts(note.id, note.tags, note.updatedAt)) continue;
        byAlias.push(brief(note, aliasSnippet(alias)));
      }
    }
    const aliased = new Set(byAlias.map((result) => result.id));
    const withAliases = (results: LocalSearchResult[]) =>
      [...byAlias, ...results.filter((result) => !aliased.has(result.id))].slice(0, limit);
    const words = (depth: number) => {
      if (mode === 'semantic') return [];
      const read = (asked: SearchQuery) =>
        this.index.search(asked, {
          limit: depth,
          infix: input.typing === true,
          filter: (doc) => accepts(doc.id, doc.tags, doc.updatedAt),
        });
      return input.typing ? searchTyped(query, read) : read(parseQuery(query));
    };
    const wordResult = (hit: ReturnType<typeof words>[number]): LocalSearchResult => {
      const cached = this.notes.cached(hit.id);
      return {
        id: hit.id,
        ...(cached?.key ? { key: cached.key } : {}),
        title: hit.title,
        titleHighlighted: hit.titleHighlighted,
        snippet: hit.snippet,
        ...shownLine(hit.id),
        heading: null,
        tags: [...hit.tags],
        ...described(cached?.agentDescription),
        kind: cached?.kind ?? 'note',
        updatedAt: hit.updatedAt,
        sources: ['full-text'],
      };
    };
    if (mode === 'full-text' || !meaning) {
      return {
        mode: 'full-text',
        results: withAliases(words(limit).map(wordResult)),
        ...(mode === 'hybrid' ? { notice: WORDS_ONLY_NOTICE } : {}),
        ...problem,
      };
    }

    const budgetMs = meaning.budgetMs ?? 0;
    const coverage = await meaning.index.update(this.meaningNotes(), {
      budgetMs,
      embed: budgetMs > 0,
    });
    // A claim that fails costs a re-embedding later, never this search.
    await bestEffort(meaning.claim?.(meaning.index.usedKeys()));
    const found = await meaning.index.search(query, {
      limit: HYBRID_DEPTH,
      filter: (id) => {
        const note = this.notes.cached(id);
        return note !== undefined && accepts(id, note.tags, note.updatedAt);
      },
    });
    const meaningResult = (hit: MeaningHit): LocalSearchResult | null => {
      const note = this.notes.cached(hit.id);
      if (!note) return null;
      return {
        id: note.id,
        ...(note.key ? { key: note.key } : {}),
        title: note.title,
        titleHighlighted: note.title,
        snippet: hit.preview,
        heading: hit.heading,
        tags: [...note.tags],
        ...described(note.agentDescription),
        kind: note.kind,
        updatedAt: note.updatedAt,
        sources: ['semantic'],
      };
    };
    let results: LocalSearchResult[] = [];
    if (mode === 'semantic') {
      for (const hit of found) {
        const result = meaningResult(hit);
        if (result) results.push(result);
        if (results.length === limit) break;
      }
    } else {
      for (const fused of fuseHybrid(words(HYBRID_DEPTH), found, meaning.index.embedder.floor)) {
        const result = fused.text
          ? {
              ...wordResult(fused.text),
              heading: fused.meaning?.heading ?? null,
              sources: fused.meaning
                ? (['full-text', 'semantic'] as const)
                : (['full-text'] as const),
            }
          : meaningResult(fused.meaning!);
        if (result) results.push({ ...result, sources: [...result.sources] });
        if (results.length === limit) break;
      }
    }
    if (mode === 'hybrid') results = withAliases(results);
    return {
      mode,
      results,
      coverage,
      ...(coverage.indexed < coverage.total ? { notice: coverageNotice(coverage) } : {}),
      ...problem,
    };
  }

  /**
   * What the graph draws beside its notes and links (PEN-379): each live note's links to notes
   * that do not exist, by the name written, and the notebook's pictures and files it shows.
   * Notes with neither are left out.
   */
  graphExtras(): {
    notes: { id: string; unresolved: string[]; attachments: { path: string; name: string }[] }[];
  } {
    const notes = [];
    const live = this.notes.live();
    // A link written without an id resolves by its title, as the editor shows it (A303).
    const titles = new Set(live.map((note) => note.title.trim().toLowerCase()));
    for (const note of live) {
      const unresolved = [
        ...new Set(
          note.links
            .filter((link) => link.noteId === null)
            .map((link) => link.target.trim())
            .filter((target) => !titles.has(target.toLowerCase())),
        ),
      ].filter(Boolean);
      if (unresolved.length === 0 && note.attachments.length === 0) continue;
      notes.push({
        id: note.id,
        unresolved,
        attachments: note.attachments.map(({ path, name }) => ({ path, name })),
      });
    }
    return { notes };
  }

  backlinks(id: string) {
    const { info: target } = this.notes.require(id);
    const linked = new Map<string, LocalBacklink>();
    const live = this.notes.live();
    const isHere = linksTo(id, live);
    for (const note of live) {
      if (note.id === id) continue;
      for (const link of note.links) {
        if (!isHere(link)) continue;
        const key = `${note.id}\u0000${link.heading ?? ''}\u0000${link.embed}`;
        const row = linked.get(key);
        if (row) row.count++;
        else
          linked.set(key, {
            id: note.id,
            ...(note.key ? { key: note.key } : {}),
            title: note.title,
            ...described(note.agentDescription),
            updatedAt: note.updatedAt,
            heading: link.heading,
            embed: link.embed,
            count: 1,
          });
      }
      if (target.key) {
        for (const ref of note.keyRefs) {
          if (ref.key !== target.key) continue;
          const key = `${note.id}\u0000\u0000false`;
          const row = linked.get(key);
          if (row) row.count++;
          else
            linked.set(key, {
              id: note.id,
              ...(note.key ? { key: note.key } : {}),
              title: note.title,
              ...described(note.agentDescription),
              updatedAt: note.updatedAt,
              heading: null,
              embed: false,
              count: 1,
            });
        }
      }
    }
    const linkers = new Set([...linked.values()].map((row) => row.id));
    const unlinked: Array<{ id: string; title: string; updatedAt: number; snippet: string }> = [];
    // The title and each alias (PEN-365), as phrases: the first that names a note shows.
    const names = [target.title, ...aliasesOf(target.properties)]
      .map((name) => name.replace(/["*]/g, ' ').trim())
      .filter(Boolean);
    if (names.length > 0) this.refresh();
    const found = new Set<string>();
    // Not one that says it only as another note's link.
    const says = (other: string, words: string): boolean => {
      const note = this.notes.cached(other);
      const pattern = mentionPattern([words], 'iu');
      if (!note || !pattern || !pattern.test(note.text)) return true;
      return pattern.test(outsideLinks(note.text, note.links));
    };
    for (const words of names) {
      if (unlinked.length >= 20) break;
      for (const hit of this.index.search(parseQuery(`"${words}"`), {
        limit: 20,
        filter: (doc) =>
          doc.id !== id && !linkers.has(doc.id) && !found.has(doc.id) && says(doc.id, words),
      })) {
        if (unlinked.length >= 20) break;
        found.add(hit.id);
        unlinked.push({
          id: hit.id,
          title: hit.title,
          updatedAt: hit.updatedAt,
          snippet: hit.snippet,
        });
      }
    }
    return {
      title: target.title,
      linked: [...linked.values()].sort((a, b) => b.updatedAt - a.updatedAt),
      unlinked,
    };
  }
}
