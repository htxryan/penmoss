/**
 * The owner's checks a git notebook asks for (D34; T21 of PEN-219 moved them out of
 * git-notebooks.ts): Delete for good (A828, A855), confirming it again, and History's restore or
 * revert (A877, A901), each in main's own words, naming notes as the branch has them.
 */
import type { NodeGitTransport } from '@penmoss/git-notebook/system-git';
import { purgedAt, titlesAt } from '@penmoss/git-notebook/purge-check';
import { refuse, type GitAnswer, type OwnerCheck } from './git-answers';
import type { PurgeGuard } from './git-notebook-guards';
import { NOTE_ID, type GitNotebookEntry, type GitNotebookStore } from './git-notebook-store';
import { fitWords, noteWords, repositoryWords } from './owner-words';

/** At most this many confirmed purges wait for their push. */
const MAX_PURGES = 1000;

/** A note a sync would delete for good, as Settings lists it before confirming again (A855). */
export interface PendingPurge {
  readonly id: string;
  /** Its title at head ('' for none). */
  readonly title: string;
  /** Confirmed on this Mac once already (its confirmation ran out); false: never confirmed here. */
  readonly confirmedBefore: boolean;
}

/** What the checks reach in `GitNotebooks`. */
export interface ConfirmParts {
  readonly store: GitNotebookStore;
  readonly guard: PurgeGuard;
  readonly transportFor: (entry: GitNotebookEntry) => NodeGitTransport;
  readonly ownerCheck: OwnerCheck;
  readonly now: () => number;
}

/** The owner's checks, for `GitNotebooks`. */
export class GitNotebookConfirms {
  constructor(private readonly deps: ConfirmParts) {}

  /**
   * Delete for good in a git notebook (D34, A828, A855): the owner check, in main's own words,
   * for one note of one notebook. Only a commit that deletes for good a note confirmed here gets
   * through `op` (the page's own word is not enough); the confirmation goes once its push lands.
   */
  async purgeCheck(localId: unknown, noteIds: unknown): Promise<GitAnswer<null>> {
    const entry = await this.deps.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    const list = typeof noteIds === 'string' ? [noteIds] : noteIds;
    if (
      !Array.isArray(list) ||
      list.length === 0 ||
      list.length > MAX_PURGES ||
      !list.every((id) => typeof id === 'string' && NOTE_ID.test(id))
    ) {
      return { ok: false, error: refuse('invalid_request', 'Not a note id.') };
    }
    let wanted = [...new Set(list as string[])];
    const where = repositoryWords(entry.remote);
    let words: string;
    if (!Array.isArray(noteIds)) {
      // The note named as the branch has it, never as the page says (a page script may ask for
      // any id): the count and its title first, so the 200-character cut only trims the path.
      const transport = this.deps.transportFor(entry);
      const id = wanted[0]!;
      const titles = await titlesAt(
        transport,
        entry.dir ? `${entry.dir}/` : '',
        await transport.head(),
        [id],
      );
      words = fitWords(
        'delete 1 note for good (git history keeps it) in the git notebook at ',
        where,
        `: ${noteWords(id, titles.get(id))}`,
      );
    } else {
      // Confirming again (a confirmation ran out before its sync): only notes this Mac confirmed
      // once already, whose confirmation ran out, and not deleted on the branch yet. A note the
      // owner never confirmed here (a page script marked it) is refused, never confirmed with them.
      const transport = this.deps.transportFor(entry);
      const landed = await purgedAt(
        transport,
        entry.dir ? `${entry.dir}/` : '',
        await transport.head(),
      );
      wanted = wanted.filter((id) => !landed.has(id));
      const held = new Map((entry.purges ?? []).map((one) => [one.id, one.at]));
      const never = wanted.filter((id) => !held.has(id));
      if (never.length > 0) {
        return {
          ok: false,
          error: refuse(
            'never_confirmed',
            `${never.length === 1 ? 'A note' : `${never.length} notes`} here ${never.length === 1 ? 'was' : 'were'} never confirmed for Delete for good on this Mac, so none was confirmed again and the sync stays stopped.`,
          ),
        };
      }
      wanted = wanted.filter((id) =>
        this.deps.guard.needsConfirming(entry.localId, id, held.get(id)),
      );
      if (wanted.length === 0) return { ok: true, value: null };
      const count = wanted.length === 1 ? '1 note' : `${wanted.length} notes`;
      // The count and "once already" first: a long path is what gets cut.
      words = fitWords(
        `delete ${count} for good, confirmed once already on this Mac (git history keeps ${wanted.length === 1 ? 'it' : 'them'}), in the git notebook at `,
        where,
        '',
      );
    }
    const asked = await this.deps.ownerCheck(words);
    if (!asked.ok) return { ok: false, error: refuse('not_confirmed', asked.message) };
    const at = this.deps.now();
    await this.deps.store.change((registry) => ({
      version: 1,
      notebooks: registry.notebooks.map((each) => {
        if (each.localId !== entry.localId) return each;
        const kept = (each.purges ?? []).filter((one) => !wanted.includes(one.id));
        return {
          ...each,
          purges: [...kept, ...wanted.map((id) => ({ id, at }))].slice(-MAX_PURGES),
        };
      }),
    }));
    return { ok: true, value: null };
  }

  /**
   * History's restore or revert in a git notebook (A877, A901): the owner check, in main's own
   * words, naming the note as the branch has it, as Android's does. Both are ordinary edits that
   * History undoes, so nothing is recorded: the answer is the page's to wait for.
   */
  async restoreCheck(localId: unknown, noteId: unknown, revert: unknown): Promise<GitAnswer<null>> {
    const entry = await this.deps.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    if (typeof noteId !== 'string' || !NOTE_ID.test(noteId)) {
      return { ok: false, error: refuse('invalid_request', 'Not a note id.') };
    }
    const transport = this.deps.transportFor(entry);
    const titles = await titlesAt(
      transport,
      entry.dir ? `${entry.dir}/` : '',
      await transport.head(),
      [noteId],
    );
    const what =
      revert === true
        ? 'undo an earlier change (the note as it is now is saved as a version first)'
        : 'restore an earlier version (the note as it is now is saved as a version first)';
    const asked = await this.deps.ownerCheck(
      fitWords(
        `${what} in the git notebook at `,
        repositoryWords(entry.remote),
        `: ${noteWords(noteId, titles.get(noteId))}`,
      ),
    );
    if (!asked.ok) return { ok: false, error: refuse('not_confirmed', asked.message) };
    return { ok: true, value: null };
  }

  /**
   * What "Confirm Delete for good" in Settings would confirm again (A855), named by main from the
   * branch: the notes the last refused sync would have deleted for good, and those confirmed here
   * whose confirmation ran out, not deleted on the branch yet. `confirmedBefore` false: never
   * confirmed on this Mac, so it cannot be confirmed again.
   */
  async purgesToConfirm(
    localId: unknown,
    also: unknown = [],
  ): Promise<GitAnswer<readonly PendingPurge[]>> {
    const entry = await this.deps.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    // `also`: notes asked about by id (Keep note checks one has not landed), listed whatever
    // their confirmation, unless deleted on the branch.
    if (
      !Array.isArray(also) ||
      also.length > MAX_PURGES ||
      !also.every((id) => typeof id === 'string' && NOTE_ID.test(id))
    ) {
      return { ok: false, error: refuse('invalid_request', 'Not a note id.') };
    }
    const held = new Map((entry.purges ?? []).map((one) => [one.id, one.at]));
    const needs = (id: string) => this.deps.guard.needsConfirming(entry.localId, id, held.get(id));
    const ids = [
      ...new Set([
        ...[...new Set([...this.deps.guard.lastRefused(entry.localId), ...held.keys()])].filter(
          needs,
        ),
        ...(also as string[]),
      ]),
    ];
    if (ids.length === 0) return { ok: true, value: [] };
    const transport = this.deps.transportFor(entry);
    const root = entry.dir ? `${entry.dir}/` : '';
    const head = await transport.head();
    const landed = await purgedAt(transport, root, head);
    const left = ids.filter((id) => !landed.has(id));
    const titles = await titlesAt(transport, root, head, left);
    return {
      ok: true,
      value: left.map((id) => ({
        id,
        title: titles.get(id) ?? '',
        confirmedBefore: held.has(id),
      })),
    };
  }
}
