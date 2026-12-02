/**
 * A review round, a rebase or a CI repair on a slot (F11; T24 of PEN-219 moved it out of
 * watch.ts): the prompt it starts from, and the run itself, guarded by the card's Blocked field.
 */
import type { FactoryPr, ReviewAction } from './review-decisions.ts';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Board, BoardItem } from './board.ts';
import { type CheckRun } from './checks.ts';
import type { FactoryConfig, SlotConfig } from './config.ts';
import { scopeText } from './platforms.ts';
import { guardEffects, RUN_GUARDED, RUN_STEPS } from './guard.ts';
import { newRunId } from './ledger.ts';
import { fence } from './issue.ts';
import type { IssueSpec } from './labels.ts';
import { formatMarker } from './marker.ts';
import { fill, promptTemplate, section } from './prompt.ts';
import { proofFiles } from './proof/body.ts';
import { publishRefs } from './proof/store.ts';
import { roundText } from './review.ts';
import { runRebase, runRevise, type ReviseDeps } from './revise.ts';
import { infraFailure, MAX_FLAKE_RERUNS } from './ci-failure.ts';
import { branchName } from './pr-title.ts';
import { ciFailureText, ciRepairPrompt, failedLogs, rerunFlake, rerunInfra } from './ci-watch.ts';
import type { RunDeps } from './run-deps.ts';
import { issueForAgent, planFor, runHost, runImages, stopOnError, type Factory } from './start.ts';
import { runDirIn, stateOf } from './state-paths.ts';

/**
 * The build prompt a review, rebase or CI round starts from: the issue, the agreed plan and the
 * scope, as the run's own. It had no plan, so `fill` refused it and no round could start.
 */
export function roundPrompt(
  config: FactoryConfig,
  item: BoardItem,
  spec: IssueSpec,
  issue: string,
): string {
  let plan: string;
  try {
    plan = planFor(config, item.number, spec);
  } catch {
    // The plan's copy is gone (a tracker change archives it): the round still has the issue.
    plan = 'None kept: the issue below is the spec.';
  }
  return fill(promptTemplate('implement'), {
    branch: branchName(config, item),
    issue,
    plan,
    scope: scopeText(spec.platforms),
  });
}

/** A review round, a rebase or a CI repair on a slot, guarded by the card's Blocked field. */
export async function executeRevise(
  factory: Factory,
  board: Board,
  item: BoardItem,
  spec: IssueSpec,
  slot: SlotConfig,
  pr: FactoryPr,
  action: Extract<ReviewAction, { kind: 'round' | 'rebase' | 'repair' }>,
  log: (line: string) => void,
  /** What the round waits for, for the daemon's status.json (F10). */
  waitingFor?: (reason: string | null) => void,
): Promise<string> {
  const { config, gh, tracker } = factory;
  const runId = newRunId(item.number);
  const { text } = await issueForAgent(
    tracker,
    await tracker.readIssue(item.number),
    runImages(config, runId),
  );
  const base = roundPrompt(config, item, spec, text);
  const items = action.kind === 'round' ? action.state.items : [];
  const deps = await runHost(factory, board, item, spec, slot, runId, log, waitingFor);

  const logs = action.kind === 'repair' ? await failedLogs(deps, action.failed) : [];
  const prompt =
    action.kind === 'round'
      ? `${base}\n\n${section('review-round', { pr: pr.url, items: roundText(items, fence) })}`
      : action.kind === 'rebase'
        ? base
        : ciRepairText(base, pr.url, action.failed, logs);
  const dir = join(runDirIn(stateOf(config), runId), 'proof');
  const revise: ReviseDeps = {
    ...deps,
    prComment: async (url, body, proof = []) => {
      mkdirSync(dir, { recursive: true });
      const file = join(dir, `comment-${Date.now()}.md`);
      const refs = proof
        .map((p) => [p.label, p.image, p.video] as const)
        .flatMap(([label, image, video]) => [
          ...(image ? [`![${label.replaceAll(/[[\]\n]/g, ' ')}](./${image})`] : []),
          ...(video ? [`[▶ Watch the recording (MP4)](./${video})`] : []),
        ]);
      const text = refs.length ? `${body}\n\n${refs.join('\n\n')}` : body;
      writeFileSync(
        file,
        await publishRefs(text, dir, proofFiles(proof), factory.proof, `runs/${runId}`),
      );
      await gh.run(['pr', 'comment', url, '--repo', config.repo, '--body-file', file]);
    },
    replyToThread: async (threadId, body) => {
      await gh.graphql(
        'mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) { comment { id } } }',
        { thread: threadId, body },
      );
    },
  };
  const isBlocked = () => tracker.isBlocked(item.number);
  // A run's steps, and the round's PR replies: Blocked stops it at the next one (R23).
  const guarded = guardEffects(
    revise,
    [...RUN_GUARDED, 'prComment', 'replyToThread'],
    item.number,
    isBlocked,
    { ...RUN_STEPS, prComment: 'a PR comment', replyToThread: 'a reply on the PR' },
  );
  try {
    if (action.kind === 'repair') {
      const before = await beforeRepairInReview(guarded, item, pr.url, action.failed, logs);
      if (before) return before;
    }
    const input = {
      item,
      spec,
      pr: pr.url,
      branch: branchName(config, item),
      items,
      prompt,
      ...(action.kind === 'repair' ? { ciRepair: true as const } : {}),
    };
    const outcome =
      action.kind === 'rebase' ? await runRebase(guarded, input) : await runRevise(guarded, input);
    return outcome.kind;
  } catch (error) {
    const message = await stopOnError(
      deps,
      tracker,
      item,
      runId,
      error,
      (m) => `A review round stopped on an error: ${m}`,
    );
    return message === undefined ? 'stopped' : `blocked: ${message}`;
  }
}

/**
 * What a red check in review gets before a repair round. The runners' infrastructure, not the
 * branch (A1312): its failed jobs are re-run, at most `MAX_INFRA_RERUNS` times per Actions run
 * as the ledger counts them, then Blocked. Tests the branch doesn't touch, in jobs that pass on
 * main (A1328): one re-run per PR. A PR that has had `rounds.ciRepair` repair rounds already,
 * in any run (A1313): Blocked. Undefined when the repair round goes ahead.
 */
export async function beforeRepairInReview(
  deps: Pick<
    RunDeps,
    'config' | 'runId' | 'rerunFailed' | 'comment' | 'log' | 'setBlocked' | 'ciHistory'
  > &
    Partial<Pick<RunDeps, 'diff' | 'mainRunJobs'>>,
  item: BoardItem,
  pr: string,
  failed: readonly CheckRun[],
  logs: readonly string[],
): Promise<'rerun' | 'blocked' | undefined> {
  const history = deps.ciHistory?.(item.number, pr);
  const failure = ciFailureText(pr, failed, logs);
  const block = async (reason: string, body: string) => {
    deps.log('blocked', { reason });
    await deps.comment(
      item.number,
      `${body}\n\n${formatMarker({ run: deps.runId, phase: 'revise', event: 'blocked' })}`,
    );
    await deps.setBlocked(item);
    return 'blocked' as const;
  };
  const infra = infraFailure(failed, logs);
  if (infra) {
    const rerun = await rerunInfra(deps, { item, pr }, infra, new Map(history?.reruns), failure);
    return rerun.kind === 'rerun' ? 'rerun' : block(rerun.reason, rerun.body);
  }
  const branch = branchName(deps.config, item);
  if (
    (history?.flakeReruns ?? 0) < MAX_FLAKE_RERUNS &&
    (await rerunFlake(deps, { item, pr, branch }, failed, logs))
  )
    return 'rerun';
  const repairs = history?.repairs ?? 0;
  if (repairs >= deps.config.rounds.ciRepair)
    return block('ci-red', `CI is still red after ${repairs} repair round(s): ${failure}`);
  return undefined;
}

/** A repair round in review (F11): the failed checks and their last log lines (A1278). */
export function ciRepairText(
  base: string,
  pr: string,
  failed: readonly CheckRun[],
  logs: readonly string[],
): string {
  return ciRepairPrompt(
    base,
    `CI failed on ${pr}`,
    `The PR is in review and these checks failed: ${failed.map((c) => `${c.name} (${c.link})`).join(', ')}.`,
    logs.join('\n\n'),
  );
}
