// scripts/docs-style.mjs against fixture pages and the real user docs (A1725).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { problems } from './docs-style.mjs';

const page = (/** @type {string} */ body) => `---\ntitle: Fixture\n---\n\n${body}\n`;

test('the user docs pass', () => {
  const run = spawnSync('node', ['scripts/docs-style.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('fails on history, reassurance and filler', () => {
  for (const [line, hit] of [
    ['Commands copied before November 2026 run slower.', 'before November 2026'],
    ['Older copies keep their row.', 'Older copies'],
    ['If your relay predates the app, upload it.', 'predates'],
    ['The old command still works.', 'still works'],
    ['The menu is no longer here.', 'no longer'],
    ['Your notes stay as they are.', 'stay as they are'],
    ['**Not Now** is fine.', 'is fine'],
    ['This page shows you how.', 'This page shows'],
    ['Simply choose **Copy**.', 'Simply'],
  ]) {
    const found = problems(page(line ?? ''));
    assert.equal(found.length, 1, line);
    assert.ok(found[0]?.includes(`"${hit}"`), found[0]);
  }
});

test('fails on a tour of the screen and on links into the app', () => {
  const tour =
    '- The ⋮ menu has **Comments**, **Version History**, **Local Graph**, **Word Count** and **Move to Trash**.';
  assert.match(problems(page(tour))[0] ?? '', /tour of the screen/);
  assert.deepEqual(problems(page('Pick **Light**, **Dark** or **System**.')), []);
  assert.match(problems(page('`penmoss://capture` opens Quick capture.'))[0] ?? '', /power-user/);
});

test('names the file and line, in a bullet too', () => {
  assert.deepEqual(problems(page('Intro.\n\n- Nothing is lost.'), 'x.md'), [
    'x.md:7: "Nothing is lost" is reassurance: delete it',
  ]);
});

test('skips frontmatter, headings, tables, code, inline code and bold names', () => {
  const body = [
    '## Before November 2026',
    '| Older copies | legacy |',
    '```sh',
    '# this used to work',
    '```',
    'Run `penmoss --legacy` to see.',
    'Open **Older Copies**.',
  ].join('\n');
  assert.deepEqual(problems(`---\ntitle: Used to\n---\n\n${body}\n`), []);
});

test('fails on a paragraph of more than 4 sentences or 80 words', () => {
  assert.deepEqual(problems(page('One. Two. Three. Four.')), []);
  assert.match(problems(page('One. Two. Three. Four. Five.'))[0] ?? '', /5 sentences/);
  assert.match(problems(page(Array(81).fill('word').join(' ')))[0] ?? '', /81 words/);
});
