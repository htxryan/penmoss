/**
 * Agent activity for git notebooks (#172, A920; T42's A561): lists workspace changes made by
 * agent writers over the last 30 days and undoes entries atomically on the live WorkspaceDoc.
 */
import { displayTitle } from '@penmoss/core/titles';
import * as Y from '@y/y';
import { titleAt } from '../at-commit';
import { commitWriter } from '../history';
import type { Layout } from '../layout';
import { purgedIds } from '../purge';
import { commitSessions } from '../sessions';
import type { CommitInfo, GitTransport } from '../transport';
import { WorkspaceCursor } from './cursor';
import {
  activityId,
  actorLabel,
  changesOf,
  type ActivityEntry,
  type Derived,
  type Inverse,
  type Reading,
} from './diff';
import {
  applyInverses,
  hex,
  leftToUndo,
  liveView,
  undoneOf,
  WORKSPACE_AGENT_UNDONE,
  type LiveView,
  type UndoResult,
} from './undo';

export type { ActivityEntry, UndoResult };

/** How long an entry is listed (A561). */
const ACTIVITY_DAYS = 30;
const ACTIVITY_LIST_MAX = 500;
/** The most workspace commits read back for the list. */
const LOG_LIMIT = 1000;

interface Change {
  readonly entry: ActivityEntry;
  readonly commit: string;
  readonly inverses: readonly Inverse[];
}

export class AgentActivity {
  private readonly cursor: WorkspaceCursor;
  /**
   * Whether a marked commit's change is left to undo, by the live workspace's state (its state
   * vector and what is purged): the same list asked again checks nothing (#174 merge check).
   */
  private readonly marksChecked = new Map<string, Map<string, boolean>>();
  /** Each agent commit's change, by commit, with the titles it was worded with. */
  private readonly derived = new Map<string, Derived>();

  constructor(
    private readonly transport: Pick<GitTransport, 'log' | 'list' | 'read' | 'readDir'>,
    private readonly layout: Layout,
    /** A note's title for the summaries (the live replica's); null: "Untitled". */
    private readonly titleOf: (noteId: string) => string | null = () => null,
  ) {
    this.cursor = new WorkspaceCursor(transport, layout);
  }

  private remember(state: string, commit: string, left: boolean): void {
    let byCommit = this.marksChecked.get(state);
    if (!byCommit) {
      // Only the newest state is asked about again; an older one never is.
      this.marksChecked.clear();
      byCommit = new Map();
      this.marksChecked.set(state, byCommit);
    }
    byCommit.set(commit, left);
  }

  /** The notes deleted for good at the newest commit that changed the workspace. */
  private async purgedAtHead(readings: Map<string, Reading> = new Map()): Promise<Set<string>> {
    const [newest] = await this.transport.log({
      paths: [`${this.layout.base}workspace/`],
      limit: 1,
    });
    if (!newest) return new Set();
    return new Set((await this.cursor.readingAt(newest.id, readings)).purged);
  }

  /** A note's title: the live replica's, else as the branch had it at `commit`. */
  private async titleAt(commit: string, noteId: string): Promise<string | null> {
    return (
      this.titleOf(noteId) ?? ((await titleAt(this.transport, this.layout, noteId, commit)) || null)
    );
  }

  /**
   * What one agent commit changed, as kept (#174 merge check): a commit never changes, so only
   * the titles it names are checked again, against this device's notes. Null when it was never
   * read, or one of those notes was renamed since.
   */
  private kept(commit: string): Derived | null {
    const kept = this.derived.get(commit);
    return kept && [...kept.titles].every(([id, title]) => (this.titleOf(id) ?? title) === title)
      ? kept
      : null;
  }

  /** What one agent commit changed (its kinds, words and inverses), read from the branch and kept. */
  private async changeOf(
    commit: CommitInfo,
    /** This list's readings by commit: a parent is the commit after it's, decoded once. */
    readings: Map<string, Reading>,
  ): Promise<Derived> {
    // One after the other: both move the one cursor.
    const before = await this.cursor.readingAt(commit.parents[0] ?? null, readings);
    const after = await this.cursor.readingAt(commit.id, readings);
    const titles = await this.titlesOf(before, after, commit.id);
    const change = { ...changesOf(before, after, commit.at, titles), titles };
    this.derived.set(commit.id, change);
    return change;
  }

  /** The titles of the notes `after` moved: the live replica's, else the note's at `commit`. */
  private async titlesOf(
    before: Reading,
    after: Reading,
    commit: string,
  ): Promise<Map<string, string>> {
    const was = new Map(before.workspace.notes.map((note) => [note.id, note]));
    const moved = after.workspace.notes.filter((note) => {
      const old = was.get(note.id);
      return old && (old.folderId !== note.folderId || old.position !== note.position);
    });
    const titles = new Map<string, string>();
    for (const note of moved) {
      // Not here (deleted for good since, or never opened): as the branch had it then.
      const title =
        this.titleOf(note.id) ?? (await titleAt(this.transport, this.layout, note.id, commit));
      if (title !== null) titles.set(note.id, title);
    }
    return titles;
  }

  private async changes(live: Y.Doc, now: number): Promise<Change[]> {
    const since = now - ACTIVITY_DAYS * 24 * 60 * 60 * 1000;
    const commits: readonly CommitInfo[] = await this.transport.log({
      paths: [`${this.layout.base}workspace/`],
      limit: LOG_LIMIT,
    });
    // The agents' commits in the window, newest first, each with its change if kept.
    const agents: { commit: CommitInfo; kept: Derived | null }[] = [];
    for (const commit of commits) {
      if (commit.at < since) break;
      if (commitWriter(commit.message)?.kind !== 'agent') continue;
      agents.push({ commit, kept: this.kept(commit.id) });
    }
    // Those not kept read oldest first, each parent just before its commit, so the cursor only
    // ever moves forward over files that grew (#174 merge check). Past the list's length, a
    // commit is read only if the loop below gets to it.
    const readings = new Map<string, Reading>();
    for (const { commit, kept } of agents.slice(0, ACTIVITY_LIST_MAX).reverse()) {
      if (kept) continue;
      await this.cursor.readingAt(commit.parents[0] ?? null, readings);
      await this.cursor.readingAt(commit.id, readings);
    }
    const out: Change[] = [];
    // Read once, and only when an entry is marked undone (its mark is checked, never trusted):
    // one snapshot of the live workspace for the whole list (#174 merge check).
    let view: LiveView | null = null;
    let state: string | null = null;
    let purged: ReadonlySet<string> | null = null;
    for (const { commit, kept } of agents) {
      const writer = commitWriter(commit.message)!;
      const { kinds, parts, inverses } = kept ?? (await this.changeOf(commit, readings));
      if (kinds.length === 0) continue;
      {
        const marked = undoneOf(live, commit.id);
        let undone: { at: number; by: string } | null = null;
        if (marked) {
          if (state === null) {
            purged = new Set([...purgedIds(live), ...(await this.purgedAtHead(readings))]);
            state = `${hex(Y.encodeStateVector(live))}:${[...purged].sort().join(',')}`;
          }
          let left = this.marksChecked.get(state)?.get(commit.id);
          if (left === undefined) {
            view ??= liveView(live, now, purged!);
            left = leftToUndo(view, inverses);
            this.remember(state, commit.id, left);
          }
          undone = left ? null : marked;
        }
        out.push({
          commit: commit.id,
          inverses,
          entry: {
            id: activityId(commit.id),
            at: commit.at,
            actor: {
              id: writer.id,
              label: actorLabel(writer.label, commitSessions(commit.message)),
            },
            kinds,
            summary: parts.join('; '),
            undoneAt: undone?.at ?? null,
            undoneBy: undone?.by ?? null,
          },
        });
      }
      if (out.length >= ACTIVITY_LIST_MAX) break;
    }
    return out;
  }

  /** The last ACTIVITY_DAYS of agents' changes, newest first. */
  async list(live: Y.Doc, now: number = Date.now()): Promise<{ entries: ActivityEntry[] }> {
    return { entries: (await this.changes(live, now)).map((change) => change.entry) };
  }

  /**
   * Undoes entry `id` in `live`, as a change by `by` (the person's label), all of it or none.
   * The caller's next sync commits it.
   */
  async undo(live: Y.Doc, id: number, by: string, now: number = Date.now()): Promise<UndoResult> {
    const change = (await this.changes(live, now)).find((each) => each.entry.id === id);
    if (!change) {
      return {
        ok: false,
        status: 404,
        code: 'not_found',
        message: 'No such change in the last 30 days',
      };
    }
    if (change.entry.undoneAt !== null) return { ok: true, alreadyUndone: true, notice: null };
    // Deleted for good here (this device's marks, landed or not) or at head (another device's,
    // fetched and not merged yet): those ids are never filed again (A828, #174 review).
    const purged = new Set([...purgedIds(live), ...(await this.purgedAtHead())]);
    // On a copy first: a part that cannot be undone leaves the notebook as it is.
    const trial = new Y.Doc();
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(live));
    let keptOut: readonly string[];
    try {
      const tried = applyInverses(trial, change.inverses, now, purged);
      if (tried.refused) return tried.refused;
      keptOut = tried.keptOut;
    } finally {
      trial.destroy();
    }
    const said = await Promise.all(
      [...new Set(keptOut)].map(
        async (noteId) =>
          `“${displayTitle(await this.titleAt(change.commit, noteId))}” is already deleted for good, so it stays deleted.`,
      ),
    );
    let notices: string[] = [];
    live.transact(() => {
      notices = applyInverses(live, change.inverses, now, purged).notices;
      live.get(WORKSPACE_AGENT_UNDONE).setAttr(change.commit, { at: now, by });
    });
    notices = [...notices, ...said];
    return {
      ok: true,
      alreadyUndone: false,
      notice: notices.length > 0 ? notices.join(' ') : null,
    };
  }
}
