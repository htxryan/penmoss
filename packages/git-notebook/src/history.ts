/**
 * History for git notebooks (T50 G6, #154; A831, A858). A note's versions are the commits that
 * touched its logs (`.penmoss/notes/<id>/`): each writer commits its own files, so every sync of a
 * device and every burst of an agent's edits is a version of its own. The note's state at a
 * version is the merge of every writer's file there. Who made it comes from the commit's
 * `Penmoss-Writer` trailer (A825) and the actor files (A829).
 *
 * The answers are `/api/notes/:id/versions`'s and MCP `get_history`'s shapes, which the apps'
 * History panel, the CLI and the local MCP read. Version ids are whole numbers: the oldest
 * commit that touched the note is 1, and each later one the next. Pushes are fast-forwards only, so an id never changes once given.
 *
 * Restore is A80's diff-apply (`restoreContent`) and Revert A81's three-way merge
 * (`revertChange`), both applied by the caller as an ordinary local change that syncs.
 */
import {
  describeChange,
  diffLines,
  splitLines,
  type ChangeDescription,
  type DiffOp,
} from '@penmoss/core/diff';
import { versionMarkdown } from '@penmoss/model/markdown';
import type * as Y from '@y/y';
import { docOfState, mergedLogs, noteFilesAt } from './at-commit';
import type { Layout } from './layout';
import { Lru } from './lru';
import type { CommitInfo, GitTransport } from './transport';
import { commitWriter } from './writer';
import { commitSessions, sessionLabel } from './sessions';
import type { WriterKind } from './writer';
import { bestEffort } from '@penmoss/core/best-effort';

export interface HistoryAuthor {
  /** The writer's id (or the commit author's email where a commit names no writer). */
  readonly id: string;
  readonly kind: WriterKind;
  readonly label: string;
  /** The agent session that made the edit, when the commit names one (PEN-152). */
  readonly session?: { readonly client: string; readonly id: string; readonly own: boolean };
}

/** A version as `GET /api/notes/:id/versions` lists it. */
export interface GitVersion {
  readonly id: number;
  /** The commit (git notebooks only). */
  readonly commit: string;
  readonly createdAt: number;
  /** `edit` for an agent's commit (its edits can be reverted, A81), else `auto`. */
  readonly reason: 'auto' | 'edit';
  readonly summary: string;
  readonly authors: HistoryAuthor[];
}

export interface GitHistory {
  /** Newest first. */
  readonly versions: GitVersion[];
  /** Changes made here and not committed yet. */
  readonly unversioned: { readonly authors: HistoryAuthor[]; readonly since: number } | null;
}

export interface GitVersionDetail {
  readonly id: number;
  readonly previousId: number | null;
  readonly markdown: string;
  readonly diff: DiffOp[];
}

export { commitWriter } from './writer';

/** Who made a commit: its `Penmoss-Writer` trailer (A825), else the commit's git identity. */
function commitAuthor(commit: CommitInfo): HistoryAuthor {
  const named = commitWriter(commit.message);
  if (named) return named;
  // A commit from before the trailer: the device's git identity.
  return { id: commit.author.email, kind: 'device', label: commit.author.name };
}

/**
 * Who made a commit's change to one note (PEN-152): the agent sessions its `Penmoss-Session`
 * trailers name for that note, else `commitAuthor`.
 */
function noteAuthors(commit: CommitInfo, noteId: string): HistoryAuthor[] {
  const author = commitAuthor(commit);
  const sessions = commitSessions(commit.message).filter((each) => each.notes.includes(noteId));
  if (author.kind !== 'agent' || sessions.length === 0) return [author];
  return sessions.map((each) => ({
    id: `${author.id}/${each.session}`,
    kind: author.kind,
    label: sessionLabel(each),
    session: { client: each.client, id: each.session, own: each.own },
  }));
}

/** The most versions listed, newest first. */
const MAX_VERSIONS = 1000;

/**
 * How long `summaries` renders versions to markdown before it lets other work run (a page's
 * input): a version of a note with thousands of edits takes 10 ms or more to render, so a count
 * of versions held the page for over 100 ms.
 */
const RENDER_MS = 25;

const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The note's markdown as History compares versions. */
function markdownOf(state: Uint8Array | null): string {
  const doc = docOfState(state);
  try {
    return versionMarkdown(doc);
  } finally {
    doc.destroy();
  }
}

/**
 * What each version changed, kept between runs (the Mac keeps it in the notebook's notes store):
 * a version never changes, so History opened again, even after a restart, reads only the
 * versions made since (A1786).
 */
export interface KeptSummaries {
  /** The note's kept summaries, by commit. */
  get(noteId: string): Promise<Readonly<Record<string, ChangeDescription>> | null>;
  /** Adds these, by commit, to the note's kept summaries. */
  add(noteId: string, more: Readonly<Record<string, ChangeDescription>>): Promise<void>;
}

/**
 * A note's versions from its git notebook's commits. Reading is batched (Ryan's review of #192,
 * finding 10): the list comes from the log alone (`versions`), and what each version changed
 * (`summaries`) is read for many versions at once: only the note's own directory at each commit,
 * in one `readDir`, never the whole tree, with a partial clone's missing blobs fetched in one
 * request. A version never changes (pushes are fast-forwards), so its markdown and summary are
 * kept for the reader's life, and a History opened again reads only the versions made since.
 */
export class NotebookHistory {
  /** Merged note states by note and commit (Restore, Revert). */
  private readonly states = new Lru<string, Uint8Array | null>(32);
  /** Each version's markdown as History compares them, by note and commit. */
  private readonly texts = new Lru<string, string>(512);
  /** What each version changed (`describeChange`), by note and commit. */
  private readonly summaryOf = new Lru<string, ChangeDescription>(5000);
  /** The commit of the version before each one (null: the first), by note and commit. */
  private readonly previousOf = new Lru<string, string | null>(5000);
  /**
   * The newest version numbered, by note: its commit and number. Past MAX_VERSIONS the list
   * starts later with every new version, so numbers are counted from this one: a number given
   * keeps naming its version for the reader's life.
   */
  private readonly numbered = new Lru<string, { commit: string; id: number }>(500);
  /** Each listed version's commit, by note and commit (a version named by its commit). */
  private readonly listed = new Lru<string, CommitInfo>(5000);

  constructor(
    private readonly transport: GitTransport,
    private readonly layout: Layout,
    private readonly kept: KeptSummaries | null = null,
  ) {}

  /**
   * The commits that touched the note's logs, oldest first (version 1 is the first), at most
   * `max` of the newest. A shorter list than `max` reaches the first version; a full one names
   * the version before each but its oldest.
   */
  private async commits(noteId: string, max = MAX_VERSIONS): Promise<CommitInfo[]> {
    const listed = await this.transport.log({
      paths: [this.layout.noteDir(noteId)],
      limit: max,
    });
    const commits = listed.reverse();
    const whole = commits.length < max;
    for (const [index, commit] of commits.entries()) {
      this.listed.set(`${noteId}:${commit.id}`, commit);
      if (index > 0) this.previousOf.set(`${noteId}:${commit.id}`, commits[index - 1]!.id);
      // As before for History's whole list (its oldest of 1,000 compares with nothing); a window
      // that stops short leaves its oldest's previous version unknown.
      else if (whole || max === MAX_VERSIONS) this.previousOf.set(`${noteId}:${commit.id}`, null);
    }
    return commits;
  }

  /** How many versions come before the oldest of `commits`, the whole list (`numbered`). */
  private before(noteId: string, commits: readonly CommitInfo[]): number {
    const known = this.numbered.get(noteId);
    const at = known ? commits.findIndex((commit) => commit.id === known.commit) : -1;
    const before = known && at >= 0 ? Math.max(0, known.id - 1 - at) : 0;
    const newest = commits.at(-1);
    if (newest) this.numbered.set(noteId, { commit: newest.id, id: before + commits.length });
    return before;
  }

  /** The note as every writer's files had it at each of `commits`, read together. */
  private async statesAt(
    noteId: string,
    commits: readonly (string | null)[],
  ): Promise<Map<string, Uint8Array | null>> {
    const out = new Map<string, Uint8Array | null>();
    const wanted: string[] = [];
    for (const commit of new Set(commits)) {
      if (commit === null) continue;
      const key = `${noteId}:${commit}`;
      if (this.states.has(key)) out.set(commit, this.states.get(key) ?? null);
      else wanted.push(commit);
    }
    const read = await noteFilesAt(this.transport, this.layout, noteId, wanted);
    for (const commit of wanted) {
      const state = mergedLogs(read.get(commit)?.values());
      this.states.set(`${noteId}:${commit}`, state);
      out.set(commit, state);
    }
    return out;
  }

  /** The note as every writer's files had it at `commit`; null where it had none. */
  async stateAt(noteId: string, commit: string): Promise<Uint8Array | null> {
    return (await this.statesAt(noteId, [commit])).get(commit) ?? null;
  }

  /** A doc of the note at `commit` (empty where it had none). */
  async docAt(noteId: string, commit: string | null): Promise<Y.Doc> {
    return docOfState(commit ? await this.stateAt(noteId, commit) : null);
  }

  /** The note's markdown at each of `commits`, the ones not known yet read together. */
  private async markdownsAt(
    noteId: string,
    commits: readonly string[],
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const wanted: string[] = [];
    for (const commit of new Set(commits)) {
      const key = `${noteId}:${commit}`;
      const known = this.texts.get(key);
      if (known !== undefined) out.set(commit, known);
      else if (this.states.has(key)) out.set(commit, markdownOf(this.states.get(key) ?? null));
      else wanted.push(commit);
    }
    const read = await noteFilesAt(this.transport, this.layout, noteId, wanted);
    let since = performance.now();
    for (const commit of wanted) {
      // Rendering a long note's markdown takes a few ms: a window's page stays responsive.
      if (performance.now() - since >= RENDER_MS) {
        await nextTurn();
        since = performance.now();
      }
      out.set(commit, markdownOf(mergedLogs(read.get(commit)?.values())));
    }
    for (const [commit, markdown] of out) this.texts.set(`${noteId}:${commit}`, markdown);
    return out;
  }

  private author(commit: CommitInfo): HistoryAuthor {
    return commitAuthor(commit);
  }

  /**
   * The note's versions, newest first, at most `limit` (20) of them, from the log alone: one
   * `git log`, nothing read. A version's summary is there when this reader worked it out
   * before, else '' (`summaries` reads them). With what this device changed since its last
   * commit (`dirtySince`, with `self` as the author).
   */
  async versions(
    noteId: string,
    options: {
      readonly limit?: number;
      readonly dirtySince?: number | null;
      readonly self?: HistoryAuthor | null;
      /**
       * Only the newest `limit` (and the one before them) from the log, numbered from the oldest
       * of those: a shallow clone (Android's) deepens no further than the rows shown, where the
       * whole list of 1,000 took a note of 10,000 versions 1,330 commits deep (PEN-298). Its ids
       * are the list's own: name a version by its commit (`detail`, `revertPair`, `commitOf`).
       */
      readonly window?: boolean;
    } = {},
  ): Promise<GitHistory> {
    const limit = Math.min(options.limit ?? 20, MAX_VERSIONS);
    const commits = await this.commits(
      noteId,
      options.window ? Math.min(limit + 1, MAX_VERSIONS) : MAX_VERSIONS,
    );
    const before = options.window ? 0 : this.before(noteId, commits);
    const versions: GitVersion[] = [];
    for (let index = commits.length - 1; index >= 0 && versions.length < limit; index--) {
      const commit = commits[index]!;
      const author = this.author(commit);
      const authors = noteAuthors(commit, noteId);
      versions.push({
        id: before + index + 1,
        commit: commit.id,
        createdAt: commit.at,
        reason: author.kind === 'agent' ? 'edit' : 'auto',
        summary: this.summaryOf.get(`${noteId}:${commit.id}`)?.summary ?? '',
        authors,
      });
    }
    return {
      versions,
      unversioned:
        options.dirtySince != null && options.self
          ? { authors: [options.self], since: options.dirtySince }
          : null,
    };
  }

  /**
   * What each of `versions` (as `versions` lists them) changed since the version before it,
   * by version id: every markdown not known yet read in one go.
   */
  async summaries(
    noteId: string,
    versions: readonly Pick<GitVersion, 'id' | 'commit'>[],
  ): Promise<Map<number, string>> {
    const described = await this.descriptions(noteId, versions);
    return new Map([...described].map(([id, change]) => [id, change.summary]));
  }

  /**
   * What the versions `commits` made changed, by commit; a commit that made none of the note's
   * versions is left out. Versions a list named already need no log (a windowed list's).
   */
  async summariesAt(noteId: string, commits: readonly string[]): Promise<Map<string, string>> {
    const known = (commit: string) =>
      this.listed.has(`${noteId}:${commit}`) && this.previousOf.has(`${noteId}:${commit}`);
    if (!commits.every(known)) await this.commits(noteId);
    const versions = commits
      .filter((commit) => this.listed.has(`${noteId}:${commit}`))
      .map((commit, index) => ({ id: index + 1, commit }));
    const described = await this.descriptions(noteId, versions);
    return new Map(
      versions.map((version) => [version.commit, described.get(version.id)?.summary ?? '']),
    );
  }

  /**
   * `summaries` with a few words on each change as well (History's rows, Ryan's review of #192,
   * finding 13): the same reads, kept as long.
   */
  async descriptions(
    noteId: string,
    versions: readonly Pick<GitVersion, 'id' | 'commit'>[],
  ): Promise<Map<number, ChangeDescription>> {
    const out = new Map<number, ChangeDescription>();
    const unknown = (version: Pick<GitVersion, 'id' | 'commit'>) => {
      const known = this.summaryOf.get(`${noteId}:${version.commit}`);
      if (known !== undefined) out.set(version.id, known);
      return known === undefined;
    };
    let todo = versions.filter(unknown);
    if (todo.length === 0) return out;
    if (this.kept) {
      const kept = await this.kept.get(noteId).catch(() => null);
      for (const version of todo) {
        const change = kept?.[version.commit];
        if (change) this.summaryOf.set(`${noteId}:${version.commit}`, change);
      }
      todo = todo.filter(unknown);
      if (todo.length === 0) return out;
    }
    if (todo.some((version) => !this.previousOf.has(`${noteId}:${version.commit}`))) {
      await this.commits(noteId);
    }
    const previous = (commit: string) => this.previousOf.get(`${noteId}:${commit}`) ?? null;
    const needed: string[] = [];
    for (const version of todo) {
      needed.push(version.commit);
      const before = previous(version.commit);
      if (before) needed.push(before);
    }
    const texts = await this.markdownsAt(noteId, needed);
    for (const version of todo) {
      const before = previous(version.commit);
      const change = describeChange(
        before ? (texts.get(before) ?? '') : '',
        texts.get(version.commit) ?? '',
      );
      this.summaryOf.set(`${noteId}:${version.commit}`, change);
      out.set(version.id, change);
    }
    if (this.kept) {
      const more = Object.fromEntries(
        todo.map((version) => [version.commit, out.get(version.id)!] as const),
      );
      await bestEffort(this.kept.add(noteId, more));
    }
    return out;
  }

  /**
   * The note's versions, newest first, at most `limit` (20) of them with summaries; and what
   * this device changed since its last commit (`dirtySince`, with `self` as the author).
   */
  async history(
    noteId: string,
    options: {
      readonly limit?: number;
      readonly dirtySince?: number | null;
      readonly self?: HistoryAuthor | null;
    } = {},
  ): Promise<GitHistory> {
    const listed = await this.versions(noteId, options);
    const summaries = await this.summaries(noteId, listed.versions);
    return {
      ...listed,
      versions: listed.versions.map((version) => ({
        ...version,
        summary: summaries.get(version.id) ?? version.summary,
      })),
    };
  }

  /**
   * The commit of version `id` and the one before it (null: the first). With `commit`, the
   * version that commit made, `id` only naming it in the answer: a windowed list's ids are its
   * own (`versions`), and a version listed already is found without the log.
   */
  async commitOf(
    noteId: string,
    id: number,
    commit?: string,
  ): Promise<{ commit: CommitInfo; previous: CommitInfo | null } | null> {
    if (!Number.isSafeInteger(id) || id < 1) return null;
    if (commit !== undefined) return this.versionAt(noteId, commit);
    const commits = await this.commits(noteId);
    const at = id - 1 - this.before(noteId, commits);
    const found = commits[at];
    if (!found) return null;
    return { commit: found, previous: commits[at - 1] ?? null };
  }

  /** The version `commit` made and the one before it; null when it made none of the note's. */
  private async versionAt(
    noteId: string,
    commit: string,
  ): Promise<{ commit: CommitInfo; previous: CommitInfo | null } | null> {
    const key = `${noteId}:${commit}`;
    if (!this.listed.has(key) || !this.previousOf.has(key)) await this.commits(noteId);
    const found = this.listed.get(key);
    if (!found) return null;
    const before = this.previousOf.get(key) ?? null;
    const previous = before ? (this.listed.get(`${noteId}:${before}`) ?? null) : null;
    return { commit: found, previous };
  }

  /** A version's markdown and its line diff against the version before. */
  async detail(noteId: string, id: number, commit?: string): Promise<GitVersionDetail | null> {
    const found = await this.commitOf(noteId, id, commit);
    if (!found) return null;
    const texts = await this.markdownsAt(
      noteId,
      found.previous ? [found.commit.id, found.previous.id] : [found.commit.id],
    );
    const markdown = texts.get(found.commit.id) ?? '';
    const before = found.previous ? (texts.get(found.previous.id) ?? '') : '';
    return {
      id,
      previousId: found.previous ? id - 1 : null,
      markdown,
      diff: diffLines(splitLines(before), splitLines(markdown)),
    };
  }

  /**
   * What reverting version `id` merges (A81, A831): the note after that commit and before it
   * (the commit's parent: everything other writers had then, so only this commit's change is
   * undone). Null when there is no such version.
   */
  async revertPair(
    noteId: string,
    id: number,
    commit?: string,
  ): Promise<{ before: Y.Doc; after: Y.Doc } | null> {
    const found = await this.commitOf(noteId, id, commit);
    if (!found) return null;
    const parent = found.commit.parents[0] ?? null;
    const states = await this.statesAt(noteId, [found.commit.id, parent]);
    return {
      before: docOfState(parent ? (states.get(parent) ?? null) : null),
      after: docOfState(states.get(found.commit.id) ?? null),
    };
  }
}
