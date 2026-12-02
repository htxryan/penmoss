/**
 * Merging an approved PR and seeing main through (F18; T24 of PEN-219 moved it out of
 * watch.ts), with its events in the run ledger.
 */
import type { FactoryPr } from './review-decisions.ts';
import type { BoardItem } from './board.ts';
import { prChecks } from './checks.ts';
import type { FactoryConfig } from './config.ts';
import { nodeExec } from './exec.ts';
import { BlockedByRyan, guardEffects } from './guard.ts';
import { appendLedger } from './ledger.ts';
import { notify } from './notify.ts';
import {
  ciRunsFor,
  mergeApproved,
  newestDescendantRun,
  type MainRun,
  type MergeDeps,
  type RunJob,
} from './merge.ts';
import { type Factory } from './start.ts';

/**
 * The merge's events (`resumed`, `merged`, `done`) in the run ledger as well as the daemon log,
 * the same shape as a run's, under the merge's own run id and with the card: the report counts
 * `merged`, and `unfinishedClaims` closes a claim on `merged` or `done` (a run that failed after
 * In Review left its claim open, PEN-75).
 */
export function mergeLog(
  config: FactoryConfig,
  runId: string,
  issue: number,
  log: (line: string) => void,
): MergeDeps['log'] {
  return (event, detail = {}) => {
    appendLedger(config, { run: runId, issue, event, ...detail });
    log(`${event} ${JSON.stringify(detail)}`);
  };
}

/** Merge an approved PR and see main through (F18). Needs no slot: it only waits on GitHub. */
export async function executeMerge(
  factory: Factory,
  item: BoardItem,
  pr: FactoryPr,
  log: (line: string) => void,
): Promise<string> {
  const { config, gh, tracker } = factory;
  const runId = `${item.number}-merge-${Date.now().toString(36)}`;
  const deps: MergeDeps = {
    config,
    runId,
    checks: (url) => prChecks(gh, config.repo, url),
    mergedSha: async (url) => {
      const view = await gh.json<{ state: string; mergeCommit: { oid: string } | null }>([
        ...['pr', 'view', url, '--repo', config.repo, '--json', 'state,mergeCommit'],
      ]);
      return view.state === 'MERGED' && view.mergeCommit?.oid ? view.mergeCommit.oid : undefined;
    },
    mainRunsCi: async (url, sha) => {
      try {
        const { files } = await gh.json<{ files: { path: string }[] }>([
          ...['pr', 'view', url, '--repo', config.repo, '--json', 'files'],
        ]);
        // gh lists at most 100 files: a longer list may hide code, so CI is assumed to run.
        if (files.length >= 100) return true;
        const ci = await gh.run([
          ...['api', `repos/${config.repo}/contents/.github/workflows/ci.yml?ref=${sha}`],
          ...['-H', 'Accept: application/vnd.github.raw'],
        ]);
        return ciRunsFor(
          ci,
          files.map((f) => f.path),
        );
      } catch {
        return true;
      }
    },
    runJobs: async (run) => {
      if (!run.databaseId) return Promise.reject(new Error('no run id'));
      const { jobs } = await gh.json<{ jobs: RunJob[] }>([
        ...['run', 'view', String(run.databaseId), '--repo', config.repo, '--json', 'jobs'],
      ]);
      return jobs;
    },
    rerun: async (run) => {
      if (run.databaseId)
        await gh.run(['run', 'rerun', String(run.databaseId), '--repo', config.repo]);
    },
    merge: async (url) => {
      await gh.run(['pr', 'merge', url, '--repo', config.repo, '--squash', '--delete-branch']);
      const view = await gh.json<{ mergeCommit: { oid: string } | null }>([
        'pr',
        'view',
        url,
        '--repo',
        config.repo,
        '--json',
        'mergeCommit',
      ]);
      return view.mergeCommit?.oid ?? '';
    },
    mainRuns: (sha) =>
      gh.json<MainRun[]>([
        'run',
        'list',
        '--repo',
        config.repo,
        '--branch',
        'main',
        '--commit',
        sha,
        '--json',
        'status,conclusion,url,databaseId,workflowName,createdAt',
      ]),
    newerMainRun: async (sha, run) => {
      const runs = await gh.json<MainRun[]>([
        ...['run', 'list', '--repo', config.repo, '--branch', 'main', '--event', 'push'],
        ...(run.workflowName ? ['--workflow', run.workflowName] : []),
        ...['--limit', '30', '--json'],
        'status,conclusion,url,databaseId,workflowName,createdAt,headSha',
      ]);
      // GitHub's compare says `ahead` when `head` has every commit of `base`, and more.
      return newestDescendantRun(runs, sha, run, async (base, head) => {
        const status = await gh.run([
          ...['api', `repos/${config.repo}/compare/${base}...${head}`, '--jq', '.status'],
        ]);
        return status.trim() === 'ahead';
      });
    },
    comment: (n, body) => tracker.comment(n, body),
    closeIssue: (n, body) => tracker.closeIssue(n, body),
    setStatus: (i, s) => tracker.setStatus(i, s),
    setBlocked: (i) => tracker.setBlocked(i),
    notify: (title, message) => notify(nodeExec, config, item.number, title, message, log),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
    log: mergeLog(config, runId, item.number, log),
  };
  const isBlocked = () => tracker.isBlocked(item.number);
  const guarded = guardEffects(
    deps,
    ['merge', 'comment', 'closeIssue', 'setStatus', 'setBlocked'],
    item.number,
    isBlocked,
    {
      merge: 'the merge',
      comment: 'a comment on the card',
      closeIssue: 'closing the card',
      setStatus: 'moving the card',
      setBlocked: 'setting Blocked',
    },
  );
  try {
    return (await mergeApproved(guarded, item, pr.url)).kind;
  } catch (error) {
    if (error instanceof BlockedByRyan) {
      log(`Blocked set by Ryan: stopped before ${error.step}`);
      return 'stopped';
    }
    throw error;
  }
}
