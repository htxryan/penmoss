#!/usr/bin/env node
// `task backlog:intake`: copies each open GitHub issue on htxryan/penmoss that the backlog doesn't
// have yet into Triage (D66, W14). The backlog is the Backlog base in Ryan's Penmoss notebook, one
// note per issue, so this runs on his Mac, through `gh` and the Penmoss CLI, never in CI. One way
// only: nothing in the backlog writes to GitHub, and replies stay there. An issue is known by its
// address in a note's `Source`, so running it again copies nothing twice.
//
//   node scripts/backlog-intake.mjs [--dry-run]     --dry-run only lists what it would copy
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Where the backlog is: the notebook's agent copy on this Mac, its base and its folder. */
export const BACKLOG = {
  repo: 'htxryan/penmoss',
  cli: ['/Applications/Penmoss.app/Contents/MacOS/Penmoss', '--penmoss-cli'],
  notebook: 'personal-agent',
  base: '01M9QQVPA19D9QFK729T4H9JTN',
  view: 'All',
  folder: 'Penmoss/Plan/Issues',
  tag: 'penmoss/issue',
};

/** Send feedback's P1–P4 (docs/feedback.md) as the backlog's Priority. */
const PRIORITY = /** @type {Record<string, string>} */ ({
  p1: 'Urgent',
  p2: 'High',
  p3: 'Medium',
  p4: 'Low',
});
/** A GitHub label (lower case) as the backlog's Kind. */
const KIND = /** @type {Record<string, string>} */ ({
  bug: 'Bug',
  feature: 'Feature',
  'feature request': 'Feature',
});

const MAX_TITLE = 250;
/** The apps keep a report's body inside this, so nothing here is ever cut (feedback-logs.test). */
const MAX_BODY = 60_000;

/**
 * @typedef {{ number: number; title: string; body?: string | null; url: string;
 *   createdAt?: string; author?: { login?: string } | null;
 *   labels?: ({ name?: string } | string)[] }} GitHubIssue
 */

/**
 * The backlog note for a GitHub issue. Pure, so it is tested without `gh` or a notebook.
 * The folder's auto-incrementing `PEN` key counter assigns `file.key` on creation.
 * @param {GitHubIssue} issue
 * @param {string} [repo] `owner/name`
 */
export function noteFor(issue, repo = BACKLOG.repo) {
  const names = (issue.labels ?? [])
    .map((l) => (typeof l === 'string' ? l : (l.name ?? '')).trim().toLowerCase())
    .filter(Boolean);
  const kind = names.map((n) => KIND[n]).find(Boolean);
  const priorities = names.filter((n) => PRIORITY[n]).sort();
  const title = issue.title.trim() || `GitHub issue #${issue.number}`;
  let body = (issue.body ?? '').trim();
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n\n…(cut; the rest is on GitHub)`;
  const by = issue.author?.login ? ` by \`${issue.author.login}\`` : '';
  const header = `From GitHub: [${repo}#${issue.number}](${issue.url})${by}. Reply there; this copy doesn't sync.`;
  /** @type {Record<string, string | number>} */
  const properties = { State: 'Triage', Source: issue.url };
  if (kind) properties.Kind = kind;
  const [first] = priorities;
  if (first) properties.Priority = /** @type {string} */ (PRIORITY[first]);
  if (names.includes('in-app feedback')) properties.Labels = 'in-app feedback';
  if (issue.createdAt) properties.Opened = issue.createdAt.slice(0, 10);
  return {
    title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title,
    markdown: body ? `${header}\n\n---\n\n${body}` : header,
    properties,
  };
}

/** How each property is written: `penmoss prop set <note> <name> <value> --type <type>`. */
const TYPES = /** @type {Record<string, string>} */ ({
  State: 'select',
  Kind: 'select',
  Priority: 'select',
  Labels: 'multiselect',
  Opened: 'date',
  Source: 'text',
});

/**
 * @typedef {(cmd: string, args: string[], input?: string) => string} Run runs a command and
 *   gives what it printed; throws when it fails
 */

/**
 * Copies the open issues the backlog doesn't have. Returns what it copied (or would).
 * @param {{ run: Run; dryRun?: boolean; log?: (line: string) => void }} options
 */
export function intake({ run, dryRun = false, log = () => {} }) {
  const [bin, ...prefix] = /** @type {[string, ...string[]]} */ (BACKLOG.cli);
  const penmoss = (
    /** @type {string[]} */ args,
    /** @type {string | undefined} */ input = undefined,
  ) => run(bin, [...prefix, ...args, '--notebook', BACKLOG.notebook], input);
  /** @type {GitHubIssue[]} */
  const issues = JSON.parse(
    run('gh', [
      'issue',
      'list',
      '--repo',
      BACKLOG.repo,
      '--state',
      'open',
      '--limit',
      '500',
      '--json',
      'number,title,body,url,createdAt,author,labels',
    ]),
  );
  // Every note of the base: the GitHub issue addresses already copied.
  const known = new Set();
  for (let offset = 0, first = true; ; first = false) {
    const page = JSON.parse(
      penmoss([
        'base',
        'query',
        BACKLOG.base,
        '--view',
        BACKLOG.view,
        '--limit',
        '500',
        '--json',
        // One sync a read: the pages after the first read the same copy.
        ...(first ? [] : ['--offset', String(offset), '--no-sync']),
      ]),
    );
    for (const row of page.rows) {
      if (typeof row.values.Source === 'string') known.add(row.values.Source);
    }
    if (!page.next || page.rows.length === 0) break;
    offset = page.next;
  }
  const copied = [];
  for (const issue of [...issues].sort((a, b) => a.number - b.number)) {
    if (known.has(issue.url)) continue;
    const note = noteFor(issue);
    if (dryRun) {
      copied.push(note.title);
      log(`Would copy ${BACKLOG.repo}#${issue.number} as ${note.title}`);
      continue;
    }
    const made = JSON.parse(
      penmoss(
        [
          'new',
          note.title,
          '-',
          '--tag',
          BACKLOG.tag,
          '--folder',
          BACKLOG.folder,
          '--no-sync',
          '--json',
        ],
        note.markdown,
      ),
    );
    for (const [name, value] of Object.entries(note.properties))
      penmoss([
        'prop',
        'set',
        made.id,
        name,
        String(value),
        '--type',
        TYPES[name] ?? 'text',
        '--no-sync',
      ]);
    const label =
      typeof made.key === 'string' && made.key ? `${made.key}: ${note.title}` : note.title;
    copied.push(label);
    log(`Copied ${BACKLOG.repo}#${issue.number} as ${label}`);
  }
  if (copied.length && !dryRun) run(bin, [...prefix, 'notebook', 'sync', BACKLOG.notebook]);
  return copied;
}

function main() {
  const dryRun = process.argv.includes('--dry-run');
  /** @type {Run} */
  const run = (cmd, args, input) =>
    execFileSync(cmd, args, {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      ...(input === undefined ? {} : { input }),
    });
  const copied = intake({ run, dryRun, log: (line) => console.log(line) });
  console.log(
    copied.length
      ? `${dryRun ? 'Would copy' : 'Copied'} ${copied.length} into Triage.`
      : 'Nothing new on GitHub.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`backlog:intake: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
