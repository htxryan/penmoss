/**
 * Merge on approval (F18, #273): when Ryan approves and CI is green, the factory squash-merges,
 * watches main's CI for the merge commit, then closes the issue and moves the card to Done. A
 * red main sets Blocked with the failing jobs; the card keeps its status. A run GitHub failed with
 * no jobs is started again once first (A1260), and one whose only non-passing jobs a newer
 * merge's run cancelled is judged by that newer run (A1315). Production deploys happen in main's own workflow
 * after merge (FD24), never from a branch.
 *
 * A PR that is already merged (the daemon stopped while main's CI ran, R12) is picked up where
 * it was: main is verified for its merge commit without merging again. A change main runs no CI
 * for (docs, the site, Markdown: ci.yml's push paths, A1095) is Done once it is merged.
 */
import type { BoardItem } from './board.ts';
import type { FactoryConfig } from './config.ts';
import { summarizeChecks, type CheckRun } from './checks.ts';
import { formatMarker } from './marker.ts';

export interface MainRun {
  /** queued, in_progress or completed. */
  readonly status: string;
  /** success, failure, cancelled, skipped, or null while running. */
  readonly conclusion: string | null;
  readonly url: string;
  /** The run's ID, to name its failed jobs. */
  readonly databaseId?: number;
  /** The workflow's name ("CI"), to find its newer runs. */
  readonly workflowName?: string;
  /** When GitHub created the run, ISO. */
  readonly createdAt?: string;
  /** The commit it runs on. */
  readonly headSha?: string;
}

/**
 * Of main's `runs` (as `gh run list` gives them), the newest of `run`'s workflow created after
 * it on a commit that descends from `sha` (`ahead`: GitHub's compare), if any (A1315).
 */
export async function newestDescendantRun(
  runs: readonly MainRun[],
  sha: string,
  run: MainRun,
  ahead: (base: string, head: string) => Promise<boolean>,
): Promise<MainRun | undefined> {
  const later = runs
    .filter(
      (r) =>
        r.url !== run.url &&
        r.headSha &&
        r.headSha !== sha &&
        (!run.workflowName || r.workflowName === run.workflowName) &&
        (!run.createdAt || (r.createdAt ?? '') > run.createdAt),
    )
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
  for (const r of later) if (await ahead(sha, r.headSha!).catch(() => false)) return r;
  return undefined;
}

export interface RunJob {
  readonly name: string;
  readonly conclusion: string | null;
}

const PASSED = ['success', 'skipped', 'neutral'];

export interface MergeDeps {
  readonly config: FactoryConfig;
  readonly runId: string;
  checks(pr: string): Promise<CheckRun[]>;
  /** The PR's merge commit when it is already merged, else undefined. */
  mergedSha(pr: string): Promise<string | undefined>;
  merge(pr: string): Promise<string>;
  /** main's workflow runs for a commit (none yet right after a merge). */
  mainRuns(sha: string): Promise<MainRun[]>;
  /** Whether main's CI runs at all for the merge commit (ci.yml's push paths, A1095). */
  mainRunsCi(pr: string, sha: string): Promise<boolean>;
  /** A run's jobs. None at all means GitHub failed to start the run (0 jobs), not the code. */
  runJobs(run: MainRun): Promise<RunJob[]>;
  /** Starts a run again (`gh run rerun`). */
  rerun(run: MainRun): Promise<void>;
  /**
   * main's newest run of `run`'s workflow on a commit that descends from `sha` (not `sha`
   * itself): what a newer merge started, which a release job of `sha`'s run gave way to.
   */
  newerMainRun?(sha: string, run: MainRun): Promise<MainRun | undefined>;
  comment(issue: number, body: string): Promise<void>;
  closeIssue(issue: number, comment: string): Promise<void>;
  setStatus(item: BoardItem, status: string): Promise<void>;
  setBlocked(item: BoardItem): Promise<void>;
  notify(title: string, message: string): Promise<void>;
  sleep(ms: number): Promise<void>;
  now(): Date;
  log(event: string, detail?: Record<string, unknown>): void;
}

export type MergeOutcome =
  | { readonly kind: 'done'; readonly sha: string }
  | { readonly kind: 'not-yet'; readonly reason: string }
  | { readonly kind: 'blocked'; readonly reason: string };

export async function mergeApproved(
  deps: MergeDeps,
  item: BoardItem,
  pr: string,
): Promise<MergeOutcome> {
  const marker = (event: string) => formatMarker({ run: deps.runId, phase: 'merge', event });
  let sha = await deps.mergedSha(pr);
  if (sha) {
    deps.log('resumed', { pr, sha });
    await deps.comment(
      item.number,
      `${pr} is merged as ${sha.slice(0, 10)}. Watching main's CI.\n\n${marker('resumed')}`,
    );
  } else {
    const summary = summarizeChecks(
      await deps.checks(pr),
      deps.now(),
      deps.config.timeouts.ciMinutes,
      deps.now(),
    );
    if (summary.kind !== 'green')
      return { kind: 'not-yet', reason: `approved, but CI is ${summary.kind}` };

    sha = await deps.merge(pr);
    deps.log('merged', { pr, sha });
    await deps.comment(
      item.number,
      `Merged ${pr} as ${sha.slice(0, 10)}. Watching main's CI.\n\n${marker('merged')}`,
    );
  }
  const merged = sha;

  const done = async (how: string): Promise<MergeOutcome> => {
    // Verified: the PR said `Part of`, so the factory closes the issue itself (R20).
    await deps.closeIssue(item.number, `${how}. Done.\n\n${marker('done')}`);
    await deps.setStatus(item, deps.config.status.done);
    await deps.notify(
      `Penmoss ${item.key} is done`,
      `Merged and verified on main (${merged.slice(0, 10)}).`,
    );
    deps.log('done', { sha: merged });
    return { kind: 'done', sha: merged };
  };

  const started = deps.now();
  let runsCi: boolean | undefined;
  // Runs GitHub failed with no jobs, started again once each (they say nothing about the code).
  const rerun = new Set<string>();
  // Runs whose only non-passing jobs a newer merge's run cancelled, said once each.
  const superseded = new Set<string>();
  for (;;) {
    await deps.sleep(deps.config.pollSeconds * 1000);
    const runs = await deps.mainRuns(merged);
    const minutes = (deps.now().getTime() - started.getTime()) / 60_000;
    if (runs.length === 0) {
      // GitHub starts a push's runs within seconds, so one poll is enough to tell.
      runsCi ??= await deps.mainRunsCi(pr, merged);
      if (!runsCi)
        return done(
          `main has ${merged.slice(0, 10)}, and main runs no CI for a change like this (A1095)`,
        );
      if (minutes < deps.config.timeouts.ciMinutes) continue;
    }
    if (runs.some((r) => r.status !== 'completed')) continue;
    const failed: { run: MainRun; jobs: string[] }[] = [];
    let restarted = false;
    let waiting = false;
    const judged: string[] = [];
    for (const r of runs.filter((r) => !PASSED.includes(r.conclusion ?? ''))) {
      const jobs = await deps.runJobs(r).catch((): RunJob[] | undefined => undefined);
      if (jobs?.length === 0 && !rerun.has(r.url)) {
        rerun.add(r.url);
        await deps.rerun(r);
        deps.log('rerun', { run: r.url, why: 'no jobs' });
        restarted = true;
        continue;
      }
      const bad = (jobs ?? []).filter((j) => j.conclusion && !PASSED.includes(j.conclusion));
      // Only cancelled: a newer merge's run took the release jobs' concurrency group (ci.yml's
      // `mac-build-<ref>` cancels in progress, `releases` drops a pending job), and it builds on
      // this commit. Judge by it instead, once it finishes (A1315).
      const newer =
        bad.length > 0 && bad.every((j) => j.conclusion === 'cancelled') && deps.newerMainRun
          ? await deps.newerMainRun(merged, r).catch(() => undefined)
          : undefined;
      if (newer) {
        if (!superseded.has(r.url)) {
          superseded.add(r.url);
          deps.log('superseded', { run: r.url, by: newer.url, cancelled: bad.map((j) => j.name) });
        }
        if (newer.status !== 'completed') {
          waiting = true;
          continue;
        }
        if (PASSED.includes(newer.conclusion ?? '')) {
          judged.push(`${r.url} by ${newer.url}`);
          continue;
        }
        const later = await deps.runJobs(newer).catch((): RunJob[] => []);
        failed.push({
          run: newer,
          jobs: later
            .filter((j) => j.conclusion && !PASSED.includes(j.conclusion))
            .map((j) => j.name),
        });
        continue;
      }
      const names = bad.map((j) => j.name);
      failed.push({ run: r, jobs: jobs?.length === 0 ? ['no jobs started, twice'] : names });
    }
    if (restarted || waiting) continue;
    if (runs.length === 0 || failed.length > 0) {
      const named = failed.map(({ run, jobs }) =>
        jobs.length ? `${run.url} (${jobs.join(', ')})` : run.url,
      );
      const why =
        runs.length === 0
          ? `no CI run started on main for ${merged.slice(0, 10)} within ${deps.config.timeouts.ciMinutes} min`
          : `main's CI failed after the merge: ${named.join(', ')}`;
      await deps.comment(
        item.number,
        `${why}. Nothing more happens until you look.\n\n${marker('blocked')}`,
      );
      await deps.setBlocked(item);
      return { kind: 'blocked', reason: why };
    }
    const by = judged.length
      ? `; a newer merge's run cancelled jobs of ${judged.join(', ')}, and passed`
      : '';
    return done(
      `main is green with ${merged.slice(0, 10)} (${runs.map((r) => r.url).join(', ')}${by})`,
    );
  }
}

/** A GitHub path filter as a regular expression (`*` stays in a folder, `**` crosses them). */
function globRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (c === '*') out += '[^/]*';
    else out += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

/**
 * Whether a push of these files to main runs ci.yml, from its `on.push.paths` (later patterns
 * win, `!` excludes). With no paths found, or no files, it assumes CI runs, so the factory
 * waits for main's run rather than calling a change Done unverified.
 */
export function ciRunsFor(ciYaml: string, files: readonly string[]): boolean {
  const lines = ciYaml.split('\n');
  const push = lines.findIndex((l) => /^ {2}push:\s*$/.test(l));
  const patterns: { negated: boolean; re: RegExp }[] = [];
  if (push >= 0) {
    let i = push + 1;
    // Find `paths:` among push's own keys; a line indented less than them ends the search.
    while (i < lines.length && !/^ {4}paths:\s*$/.test(lines[i]!)) {
      if (/^ {0,3}\S/.test(lines[i]!)) break;
      i++;
    }
    if (i < lines.length && /^ {4}paths:\s*$/.test(lines[i]!))
      for (i++; i < lines.length; i++) {
        const line = lines[i]!;
        if (/^\s*(#.*)?$/.test(line)) continue;
        const m = /^ {6}- +(['"]?)(.+?)\1\s*(#.*)?$/.exec(line);
        if (!m) break;
        const glob = m[2]!;
        patterns.push({ negated: glob.startsWith('!'), re: globRegExp(glob.replace(/^!/, '')) });
      }
  }
  if (patterns.length === 0 || files.length === 0) return true;
  return files.some((file) => {
    let included = false;
    for (const p of patterns) if (p.re.test(file)) included = !p.negated;
    return included;
  });
}
