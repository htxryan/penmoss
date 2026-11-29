// Every check a pull request runs is required on main (A1723): .github/scripts/required-checks.mjs
// against fixture workflows and lists of required checks. Part of `task ci:lint`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problems } from './required-checks.mjs';

const wf = (/** @type {string} */ jobs, on = 'on:\n  pull_request:\n  push:\n') => [
  { file: 'ci.yml', text: `name: CI\n\n${on}\npermissions:\n  contents: read\n\njobs:\n${jobs}` },
];

const JOBS = `  pick:
    name: Pick
    if: github.event_name != 'workflow_dispatch' || inputs.ci
    runs-on: ubuntu-latest
  site:
    name: Site (penmoss.app)
    needs: pick
    if: needs.pick.outputs.site == 'true'
    runs-on: ubuntu-latest
  shard:
    name: E2E (shard \${{ matrix.shard }} of 3)
    needs: pick
    runs-on: ubuntu-latest
  e2e:
    name: E2E smoke
    needs: [pick, shard]
    if: always()
    runs-on: ubuntu-latest
  publish:
    name: Publish
    if: >-
      github.event_name == 'push' && github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
  mac:
    name: Mac dmg
    if: >-
      github.event_name == 'workflow_dispatch' || (github.event_name == 'push' && true)
    runs-on: macos-latest
`;

test('passes when every pull request check is required', () => {
  assert.deepEqual(problems(wf(JOBS), ['Pick', 'Site (penmoss.app)', 'E2E smoke']), []);
});

test('fails on a pull request check the ruleset leaves out', () => {
  const found = problems(wf(JOBS), ['Pick', 'E2E smoke']);
  assert.equal(found.length, 1);
  assert.match(found[0] ?? '', /"Site \(penmoss\.app\)" \(site\) runs on pull requests/);
});

test('fails on a required check no job produces, such as a renamed job', () => {
  const found = problems(wf(JOBS), ['Pick', 'Site (penmoss.app)', 'E2E smoke', 'Check']);
  assert.deepEqual(found, [
    'ruleset "main: CI checks" requires "Check", which no job on pull requests produces: every pull request would wait for it',
  ]);
});

test('fails on a matrix job no required job needs', () => {
  const found = problems(wf(JOBS), ['Pick', 'Site (penmoss.app)']);
  assert.ok(found.some((p) => /matrix job shard/.test(p)));
  assert.ok(found.some((p) => /"E2E smoke" \(e2e\)/.test(p)));
});

test('ignores jobs limited to pushes or manual runs, and workflows not on pull requests', () => {
  const found = problems(wf(JOBS), ['Pick', 'Site (penmoss.app)', 'E2E smoke']);
  assert.ok(!found.some((p) => /Publish|Mac dmg/.test(p)));
  assert.deepEqual(problems(wf(JOBS, 'on:\n  push:\n'), []), []);
});

test('counts a job whose if names pull_request', () => {
  const jobs = `  note:\n    name: Release note\n    if: github.event_name == 'pull_request'\n    runs-on: ubuntu-latest\n`;
  assert.equal(problems(wf(jobs), []).length, 1);
  assert.deepEqual(problems(wf(jobs), ['Release note']), []);
});
