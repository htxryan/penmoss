// `task backlog:intake` (D66): a GitHub issue becomes a Triage note in the backlog, once.
// Against a fake `gh` and a fake Penmoss CLI; part of `task workflows:test`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BACKLOG, intake, noteFor } from './backlog-intake.mjs';

const issue = (/** @type {number} */ n, o = {}) => ({
  number: n,
  title: `Issue ${n}`,
  body: 'It broke.',
  url: `https://github.com/htxryan/penmoss/issues/${n}`,
  createdAt: '2026-12-13T09:30:00Z',
  author: { login: 'someone' },
  labels: [],
  ...o,
});

describe('the note for a GitHub issue', () => {
  it('links back, and carries the kind, priority and label Send feedback gave it', () => {
    const note = noteFor(
      issue(412, { labels: [{ name: 'in-app feedback' }, { name: 'Bug' }, 'P4', { name: 'P2' }] }),
    );
    assert.equal(note.title, 'Issue 412');
    assert.equal(
      note.markdown,
      "From GitHub: [htxryan/penmoss#412](https://github.com/htxryan/penmoss/issues/412) by `someone`. Reply there; this copy doesn't sync.\n\n---\n\nIt broke.",
    );
    assert.deepEqual(note.properties, {
      State: 'Triage',
      Source: 'https://github.com/htxryan/penmoss/issues/412',
      Kind: 'Bug',
      // The most urgent of its P labels.
      Priority: 'High',
      Labels: 'in-app feedback',
      Opened: '2026-12-13',
    });
  });

  it('copes with no body, no labels, no title and a very long one', () => {
    const bare = noteFor(issue(7, { body: null, title: '  ', author: null }));
    assert.equal(bare.title, 'GitHub issue #7');
    assert.match(bare.markdown, /^From GitHub: \[htxryan\/penmoss#7\]\([^)]+\)\. Reply there/);
    assert.deepEqual(Object.keys(bare.properties), ['State', 'Source', 'Opened']);
    const long = noteFor(issue(8, { title: 'x'.repeat(400), body: 'y'.repeat(70_000) }));
    assert.equal(long.title.length, 250);
    assert.match(long.markdown, /…\(cut; the rest is on GitHub\)$/);
  });
});

describe('copying the open issues', () => {
  /** A fake gh and Penmoss CLI: the base's rows, and every write made. */
  const fake = (/** @type {object[]} */ issues, /** @type {object[]} */ rows) => {
    /** @type {string[][]} */
    const writes = [];
    let made = 0;
    /** @type {import('./backlog-intake.mjs').Run} */
    const run = (cmd, args, input) => {
      if (cmd === 'gh') return JSON.stringify(issues);
      const command = args.slice(BACKLOG.cli.length - 1);
      if (command[0] === 'base') return JSON.stringify({ rows, next: null });
      writes.push(input === undefined ? command : [...command, input]);
      return command[0] === 'new'
        ? JSON.stringify({ id: `note-${++made}`, key: `PEN-${341 + made}` })
        : '{}';
    };
    return { run, writes };
  };
  const rows = [
    {
      key: 'PEN-340',
      values: { 'file.key': 'PEN-340', Source: 'https://github.com/htxryan/penmoss/issues/58' },
    },
    { key: 'PEN-341', values: { 'file.key': 'PEN-341', Source: null } },
  ];

  it('copies what the backlog lacks, oldest first, using the folder key counter, then syncs once', () => {
    const { run, writes } = fake([issue(90, { labels: ['bug'] }), issue(58), issue(77)], rows);
    assert.deepEqual(intake({ run }), ['PEN-342: Issue 77', 'PEN-343: Issue 90']);
    assert.deepEqual(
      writes.filter((w) => w[0] === 'new').map((w) => w.slice(0, 2)),
      [
        ['new', 'Issue 77'],
        ['new', 'Issue 90'],
      ],
    );
    assert.deepEqual(writes[0]?.slice(2, 9), [
      '-',
      '--tag',
      'penmoss/issue',
      '--folder',
      'Penmoss/Plan/Issues',
      '--no-sync',
      '--json',
    ]);
    assert.ok(
      writes.some((w) =>
        w.join(' ').startsWith('prop set note-2 Kind Bug --type select --no-sync'),
      ),
    );
    assert.deepEqual(writes.at(-1), ['notebook', 'sync', 'personal-agent']);
  });

  it('copies nothing twice, and writes nothing on a dry run', () => {
    const again = fake([issue(58)], rows);
    assert.deepEqual(intake({ run: again.run }), []);
    assert.deepEqual(again.writes, []);
    const dry = fake([issue(77)], rows);
    assert.deepEqual(intake({ run: dry.run, dryRun: true }), ['Issue 77']);
    assert.deepEqual(dry.writes, []);
  });
});
