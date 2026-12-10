import { expect, test } from '@playwright/test';
import { zipOf } from '../../../../packages/git-notebook/test/support/archives';
import { FakeGitHubBrowse } from '../../../../packages/git-notebook/test/support/fake-github-browse';
import {
  gitNotebook,
  go,
  holdForProof,
  launch,
  mainBounds,
  removeDataDirs,
  repositoryFiles,
  type Launched,
} from './support';

// Install from GitHub… on the Mac (PEN-296 T9, A1877), where main downloads through Chromium's
// network stack: GitHub's API redirects each archive to its download, which `net.fetch` can't
// name, so main asks with `net.request` and follows it without the token. A public repository's
// latest release, then the default branch of another, then a third that claims the first's id.

const opened: Launched[] = [];
const hosts: { close: () => Promise<void> }[] = [];

test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
  for (const host of hosts.splice(0)) await host.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

const TIMELINE = {
  id: 'com.example.timeline',
  name: 'Timeline',
  version: '0.1.0',
  api: 1,
  description: 'Timelines of dated notes.',
  author: 'Jo Example',
  kinds: [
    {
      id: 'timeline',
      name: 'Timeline',
      icon: 'graph',
      storage: 'files',
      extension: 'timeline',
      viewer: 'view.html',
      new: { title: 'New Timeline…' },
    },
  ],
  permissions: ['bases'],
  network: [],
};

const release = (tag: string, manifest: object) => ({
  tag,
  assets: {
    'penmoss-plugin.zip': zipOf({
      'penmoss-plugin.json': JSON.stringify(manifest),
      'view.html': `<p>Timeline ${tag}</p>`,
    }),
  },
});

test('Install from GitHub… follows GitHub’s redirects in main, and Update… takes the next release', async () => {
  test.setTimeout(240_000);
  const github = new FakeGitHubBrowse({ token: 'gho_unused', login: 'ryan' });
  const timeline = {
    owner: 'jo',
    name: 'timeline',
    visibility: 'public' as const,
    files: { 'README.md': 'Timeline' },
    releases: [release('v0.1.0', TIMELINE)],
  };
  github.repos.push(
    timeline,
    {
      owner: 'jo',
      name: 'board',
      visibility: 'public' as const,
      // No release: the default branch's tarball.
      files: {
        'penmoss-plugin.json': JSON.stringify({
          ...TIMELINE,
          id: 'com.example.board',
          name: 'Board',
        }),
        'view.html': '<p>Board</p>',
      },
    },
    {
      owner: 'someone',
      name: 'impostor',
      visibility: 'public' as const,
      releases: [release('v9.0.0', { ...TIMELINE, name: 'Not Timeline' })],
      files: { 'README.md': 'x' },
    },
  );
  const served = await github.serve();
  hosts.push(served);
  const launched = await launch({ env: { PENMOSS_TEST_GITHUB_API: served.origin } });
  opened.push(launched);
  const { app, page, errors } = launched;
  await mainBounds(app, { x: 0, y: 0, width: 1280, height: 900 });
  const { remote } = await gitNotebook(launched, 'Personal');

  const install = async (address: string) => {
    await go(page, '/settings/plugins');
    await page.getByTestId('plugin-install-from-github').click();
    await page
      .getByTestId('plugin-install-picker')
      .getByRole('combobox', { name: 'Repository' })
      .fill(address);
    await page.keyboard.press('Enter');
  };

  // A release's zip, through the API's redirect to its download.
  await install('https://github.com/jo/timeline');
  const dialog = page.getByRole('dialog', { name: 'Install Timeline?' });
  await expect(dialog.getByTestId('plugin-install-from')).toContainText(
    'Jo Example · v0.1.0 · github.com/jo/timeline',
    { timeout: 30_000 },
  );
  await holdForProof(page);
  await dialog.getByRole('button', { name: 'Install' }).click();
  // The dialog stays, with a spinner, until it's in; then Turn On asks (PEN-339).
  const turnOn = page.getByRole('dialog', { name: 'Turn On Timeline?' });
  await expect(turnOn).toBeVisible({ timeout: 30_000 });
  await holdForProof(page);
  await turnOn.getByRole('button', { name: 'Cancel' }).click();
  await expect
    .poll(() => repositoryFiles(remote).filter((p) => p.startsWith('.penmoss/plugins/')), {
      timeout: 30_000,
    })
    .toContain('.penmoss/plugins/com.example.timeline/penmoss-origin.json');

  // A branch's tarball, the same way.
  await install('jo/board');
  const board = page.getByRole('dialog', { name: 'Install Board?' });
  await expect(board.getByTestId('plugin-install-from')).toContainText(/main @[0-9a-f]{7}/, {
    timeout: 30_000,
  });
  await board.getByRole('button', { name: 'Install' }).click();
  await page
    .getByRole('dialog', { name: 'Turn On Board?' })
    .getByRole('button', { name: 'Cancel' })
    .click({ timeout: 30_000 });
  await expect(page.getByTestId('plugin-row-com.example.board')).toBeVisible({ timeout: 30_000 });

  // Another repository's plugin with Timeline's id is refused, never installed over it.
  await install('someone/impostor');
  await expect(page.getByTestId('plugin-install-problem')).toContainText(
    'The notebook has Timeline from github.com/jo/timeline with the same id.',
    { timeout: 30_000 },
  );
  await holdForProof(page);
  await page.getByTestId('plugin-install-loading').getByRole('button', { name: 'Cancel' }).click();

  // The next release: Check for Updates finds it, Update… takes it.
  timeline.releases.push(release('v0.2.0', { ...TIMELINE, version: '0.2.0' }));
  const row = page.getByTestId('plugin-row-com.example.timeline');
  await page.getByTestId('plugin-check-for-updates').click();
  await expect(row.getByTestId('plugin-update-ready')).toHaveText('v0.2.0 is ready.', {
    timeout: 30_000,
  });
  await row.getByTestId('plugin-update').click();
  const update = page.getByRole('dialog', { name: 'Update Timeline?' });
  await expect(update).toBeVisible({ timeout: 30_000 });
  await update.getByRole('button', { name: 'Update' }).click();
  await expect(page.getByTestId('plugin-installed')).toContainText('Updated Timeline to v0.2.0');
  await expect(row).toContainText('v0.2.0, github.com/jo/timeline', { timeout: 30_000 });

  // Main asked the API and followed each redirect to the download; the download never had a
  // token (the stand-in refuses one), and no sign-in was sent anywhere.
  const paths = github.requests.map((each) => each.path);
  expect(paths.some((p) => p.startsWith('/download/'))).toBe(true);
  expect(github.requests.every((each) => each.auth === null)).toBe(true);
  expect(errors).toEqual([]);
});
