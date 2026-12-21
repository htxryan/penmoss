import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { FakeGitHubBrowse } from '@penmoss/git-notebook/testing/fake-github-browse';
import { firstRunName, launch, mainBounds } from './support';
import {
  cleanAll,
  closeAll,
  hosts,
  opened,
  recordOutsideTraffic,
  runId,
  world,
} from './git-notebooks-support';

// T81–T82 GitHub repository browsing with git credential helper & OAuth device sign-in.

const RUN = runId();

test.afterEach(() => closeAll());
test.afterAll(() => cleanAll());

test('Add a Git Notebook lists GitHub repositories with git’s own credential, and makes the notebook in one picked (T81)', async () => {
  test.setTimeout(120_000);
  const w = world();
  // git's credential helper has a token for github.com; the fake GitHub takes only that one.
  const token = `gho_e2e${RUN}0000000000000000000000`;
  const helper = join(w.root, 'credential.sh');
  writeFileSync(
    helper,
    `#!/bin/sh\n[ "$1" = get ] || exit 0\nwhile read line; do [ -z "$line" ] && break; done\necho username=x-access-token\necho password=${token}\n`,
    { mode: 0o755 },
  );
  writeFileSync(w.config, `${readFileSync(w.config, 'utf8')}[credential]\n  helper = ${helper}\n`);
  const github = new FakeGitHubBrowse({ token, login: 'ryan' });
  github.repos = [
    {
      owner: 'ryan',
      name: 'notes',
      cloneUrl: `file://${w.remote}`,
      pushedAt: '2026-11-06T10:00:00Z',
      files: null,
    },
    {
      owner: 'acme',
      name: 'wiki',
      canPush: false,
      visibility: 'internal',
      pushedAt: '2026-01-01T10:00:00Z',
      files: { 'a.md': 'a' },
    },
  ];
  const served = await github.serve();
  hosts.push(served);
  const launched = await launch({
    env: { PENMOSS_TEST_GIT_CONFIG: w.config, PENMOSS_TEST_GITHUB_API: served.origin },
  });
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1200, height: 800 });
  const { page, errors } = launched;
  const traffic: string[] = [];
  recordOutsideTraffic(page, traffic);

  // First Run C: Start a New Notebook, Use Existing Repo, the tree of repositories.
  const firstRun = page.getByTestId('first-run');
  await firstRun.getByTestId('first-run-start').click({ timeout: 30_000 });
  await firstRun.getByTestId('first-run-continue').click();
  await firstRun.getByTestId('first-run-way-existing').click();
  await firstRun.getByTestId('first-run-continue').click();
  const rows = firstRun.getByTestId('first-run-tree-repo');
  await expect(rows).toHaveCount(2, { timeout: 30_000 });
  await expect(rows.first()).toHaveAttribute('data-repo', 'ryan/notes');
  await expect(rows.last().getByTestId('first-run-repo-pick')).toBeDisabled();
  await rows.first().getByTestId('first-run-repo-pick').click();
  await expect(firstRun.getByRole('heading', { name: 'Empty Repository' })).toBeVisible();
  await firstRun.getByTestId('first-run-continue').click();
  await firstRunName(page, `Picked ${RUN}`);
  await expect(page.getByTestId('note-title')).toHaveValue('Welcome to Penmoss', {
    timeout: 30_000,
  });
  // The repository was empty: `main` exists only once the first push lands, and `expect.poll`
  // stops at a throw, so a branch not there yet reads as no files.
  const pushed = () => {
    try {
      return w.files();
    } catch {
      return [];
    }
  };
  await expect.poll(pushed, { timeout: 30_000 }).toContain('.penmoss/notebook.json');

  // main asked GitHub with git's token; the page never sent it, nor reached GitHub itself.
  expect(github.requests.length).toBeGreaterThan(0);
  expect(github.requests.every((each) => each.auth === `Bearer ${token}`)).toBe(true);
  expect(traffic.join('\n')).not.toContain(token);
  expect(traffic.join('\n')).not.toContain(served.origin);
  expect(errors).toEqual([]);
});

test('with no GitHub sign-in in git, Sign in with GitHub lists the repositories with Penmoss’s own (T82)', async () => {
  test.setTimeout(120_000);
  const w = world();
  // git has no credential for github.com; GitHub's device flow gives Penmoss this token.
  const token = `gho_e2e${RUN}1111111111111111111111`;
  const github = new FakeGitHubBrowse({ token, login: 'ryan' });
  github.repos = [
    {
      owner: 'ryan',
      name: 'notes',
      cloneUrl: `file://${w.remote}`,
      pushedAt: '2026-11-06T10:00:00Z',
      files: null,
    },
  ];
  const served = await github.serve();
  hosts.push(served);
  const launched = await launch({
    env: {
      PENMOSS_TEST_GIT_CONFIG: w.config,
      PENMOSS_TEST_GITHUB_API: served.origin,
      PENMOSS_TEST_GITHUB_WEB: served.origin,
      PENMOSS_TEST_GITHUB_CLIENT_ID: github.device.clientId,
    },
  });
  opened.push(launched);
  await mainBounds(launched.app, { x: 0, y: 0, width: 1200, height: 800 });
  const { page, errors } = launched;
  const traffic: string[] = [];
  recordOutsideTraffic(page, traffic);

  // First Run C: Start a New Notebook, Use Existing Repo; git has no sign-in, so Sign In to GitHub.
  const firstRun = page.getByTestId('first-run');
  await firstRun.getByTestId('first-run-start').click({ timeout: 30_000 });
  await firstRun.getByTestId('first-run-continue').click();
  await firstRun.getByTestId('first-run-way-existing').click();
  await firstRun.getByTestId('first-run-continue').click();
  await firstRun.getByTestId('first-run-signin').click({ timeout: 30_000 });
  await expect(firstRun.getByTestId('github-signin-code')).toHaveText(github.device.userCode);
  expect(github.device.codes).toBe(1);
  github.approve();
  await expect(firstRun.getByTestId('first-run-signed-in')).toContainText('Signed in as ryan', {
    timeout: 30_000,
  });
  await firstRun.getByTestId('first-run-continue').click();
  await expect(firstRun.getByTestId('first-run-via')).toHaveText('ryan', {
    timeout: 30_000,
  });
  await firstRun
    .getByTestId('first-run-tree-repo')
    .first()
    .getByTestId('first-run-repo-pick')
    .click();
  await expect(firstRun.getByRole('heading', { name: 'Empty Repository' })).toBeVisible();
  await firstRun.getByTestId('first-run-continue').click();
  await firstRunName(page, `Signed in ${RUN}`);
  await expect(page.getByTestId('note-title')).toHaveValue('Welcome to Penmoss', {
    timeout: 30_000,
  });

  // The API was asked with the device flow's token only, and only by main.
  const api = github.requests.filter((each) => !each.path.startsWith('/login/'));
  expect(api.length).toBeGreaterThan(0);
  expect(api.every((each) => each.auth === `Bearer ${token}`)).toBe(true);
  expect(traffic.join('\n')).not.toContain(token);
  expect(traffic.join('\n')).not.toContain(github.device.deviceCode);
  expect(traffic.join('\n')).not.toContain(served.origin);
  expect(errors).toEqual([]);
});
