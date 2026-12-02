/**
 * What the daemon decides for each In review card (F11, F18; T24 of PEN-219 moved it out of
 * watch.ts): find the factory's PR for it, read what Ryan has said, and choose a review round, a
 * rebase of a PR main has moved past (F6), a repair of a red check, or a merge on approval.
 * Blocked cards are never looked at (R23).
 */
import type { BoardItem } from './board.ts';
import { prChecks, summarizeChecks, type CheckRun } from './checks.ts';
import { MARKER_NAME } from './marker.ts';
import { readConversation, reviewState, type ReviewState } from './review.ts';
import { branchName } from './pr-title.ts';
import { type Factory } from './start.ts';

export interface FactoryPr {
  readonly number: number;
  readonly url: string;
  readonly state: 'OPEN' | 'MERGED' | 'CLOSED';
  /** GitHub's MERGEABLE, CONFLICTING or UNKNOWN (still being worked out). */
  readonly mergeable?: string;
  /** DIRTY (conflicts), BEHIND (main must be merged in first), CLEAN, BLOCKED… */
  readonly mergeStateStatus?: string;
}

/** Whether main has moved past the PR so it can't merge as it is: it needs a rebase (F6). */
function mainMovedPast(pr: FactoryPr): boolean {
  return (
    pr.mergeable === 'CONFLICTING' ||
    pr.mergeStateStatus === 'DIRTY' ||
    pr.mergeStateStatus === 'BEHIND'
  );
}

export async function findPr(factory: Factory, item: BoardItem): Promise<FactoryPr | undefined> {
  const prs = await factory.gh.json<FactoryPr[]>([
    'pr',
    'list',
    '--repo',
    factory.config.repo,
    '--head',
    branchName(factory.config, item),
    '--state',
    'all',
    '--json',
    'number,url,state,mergeable,mergeStateStatus',
  ]);
  return prs[0];
}

export type ReviewAction =
  | { readonly kind: 'none'; readonly reason: string }
  | { readonly kind: 'round'; readonly state: Extract<ReviewState, { kind: 'round' }> }
  | { readonly kind: 'rebase' }
  | { readonly kind: 'repair'; readonly failed: readonly CheckRun[] }
  | { readonly kind: 'merge' };

/** The next thing to do for an In review card's PR. */
export async function nextReviewAction(
  factory: Factory,
  pr: FactoryPr,
  now: Date,
): Promise<ReviewAction> {
  // Merged while the daemon was away (it stopped while main's CI ran, or Ryan merged it):
  // verify main and finish the card, so it never stays In review (R12, R20).
  if (pr.state === 'MERGED') return { kind: 'merge' };
  if (pr.state !== 'OPEN') return { kind: 'none', reason: `the PR is ${pr.state.toLowerCase()}` };
  const { config, gh } = factory;
  const conversation = await readConversation(
    gh,
    config.repo,
    pr.number,
    MARKER_NAME,
    config.publisher.login,
  );
  const state = reviewState(
    conversation,
    config.owner,
    config.publisher.login,
    now,
    config.review.commentQuietMinutes,
  );
  if (state.kind === 'round') return { kind: 'round', state };
  // Before checks or a merge: a PR that conflicts with main gets no new CI and can't merge.
  if (mainMovedPast(pr)) return { kind: 'rebase' };
  const checks = await prChecks(gh, config.repo, pr.url);
  const ci = summarizeChecks(checks, now, config.timeouts.ciMinutes, new Date(0));
  if (ci.kind === 'red') return { kind: 'repair', failed: ci.failed };
  if (state.kind === 'approved')
    return ci.kind === 'green'
      ? { kind: 'merge' }
      : { kind: 'none', reason: `approved; CI is ${ci.kind}` };
  return { kind: 'none', reason: state.reason };
}
