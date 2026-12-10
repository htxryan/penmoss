/**
 * Install from GitHub… and Check for Updates (PEN-296 T9), on the stand-in Mac: pick one of your
 * repositories, see what its plugin adds and asks, install it into the notebook (pushed at once,
 * for every device) where it is off until turned on; a newer release is found, and one that asks
 * for more pauses it until it is turned on again. A pasted address of a public repository needs
 * no sign-in, and a repository with no plugin says so.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { zipOf } from '../../../../packages/git-notebook/test/support/archives';
import { expect, seeded, test, type Page } from './fixtures';
import { collectErrors } from './support/app';
import { remoteFiles, remoteText } from './support/remote';

const EVIDENCE_DIR = process.env['EVIDENCE_DIR'];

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

test.use({
  seed: { folders: ['Projects'], notes: [{ title: 'Plain', folder: 'Projects', markdown: 'x' }] },
});

async function settings(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('tree', { name: 'Folders and notes' })).toBeVisible({
    timeout: 30_000,
  });
  await page.goto('/settings/plugins');
  return page.getByTestId('plugins-settings');
}

async function shoot(page: Page, name: string, dir: string) {
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' });
}

test('Install from GitHub… picks a repository, says what it adds, and Check for Updates finds the next release', async ({
  page,
  host,
  notebook,
}, info) => {
  const errors = collectErrors(page);
  const { remote } = seeded(notebook);
  const dir = EVIDENCE_DIR ?? info.outputPath('plugins-github');
  host.signInGit();
  const timelineRepo = {
    owner: 'jo',
    name: 'timeline',
    pushedAt: new Date().toISOString(),
    files: { 'README.md': 'Timeline' },
    releases: [release('v0.1.0', TIMELINE)],
  };
  host.githubRepos.repos.push(timelineRepo, {
    owner: 'ryan',
    name: 'notes',
    pushedAt: new Date(Date.now() - 86_400_000).toISOString(),
    files: { 'README.md': 'notes' },
  });
  const view = await settings(page);
  await expect(view.getByTestId('plugin-updates-row')).toHaveCount(0);
  await view.getByTestId('plugin-install-from-github').click();

  // The app's picker: your repositories, found by typing.
  const picker = page.getByTestId('plugin-install-picker');
  await expect(picker.getByTestId('plugin-install-repo')).toHaveCount(2);
  await picker.getByRole('combobox', { name: 'Repository' }).fill('timel');
  await expect(picker.getByTestId('plugin-install-repo')).toHaveCount(1);
  await shoot(page, 'install-picker', dir);
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Install Timeline?' });
  await expect(dialog.getByTestId('plugin-install-from')).toContainText(
    'Jo Example · v0.1.0 · github.com/jo/timeline',
  );
  await expect(dialog.getByTestId('plugin-adds')).toContainText('Timeline Items');
  await expect(dialog.getByTestId('plugin-asks').getByRole('listitem')).toHaveCount(1);
  await shoot(page, 'install-confirm', dir);
  await dialog.getByRole('button', { name: 'Install' }).click();
  // Once it's in, Turn On asks at once (PEN-339): no toast to miss.
  const turnOn = page.getByRole('dialog', { name: 'Turn On Timeline?' });
  await expect(turnOn).toBeVisible();
  await expect(page.getByTestId('plugin-installed')).toHaveCount(0);
  await shoot(page, 'install-turn-on', dir);
  await turnOn.getByRole('button', { name: 'Turn On' }).click();

  // In the notebook, pushed at once for every device, with where it came from; off here.
  await expect
    .poll(() =>
      remoteFiles(host, remote)
        .filter((p) => p.startsWith('.penmoss/plugins/'))
        .sort(),
    )
    .toEqual([
      '.penmoss/plugins/com.example.timeline/penmoss-origin.json',
      '.penmoss/plugins/com.example.timeline/penmoss-plugin.json',
      '.penmoss/plugins/com.example.timeline/view.html',
    ]);
  expect(
    JSON.parse(
      remoteText(host, remote, '.penmoss/plugins/com.example.timeline/penmoss-origin.json')!,
    ),
  ).toMatchObject({ repo: 'jo/timeline', release: 'v0.1.0' });
  const row = view.getByTestId('plugin-row-com.example.timeline');
  await expect(row).toContainText('From Jo Example, v0.1.0, github.com/jo/timeline.', {
    timeout: 30_000,
  });
  await expect(row.getByTestId('plugin-switch')).toBeChecked();

  // Up to date, then a release that asks for more.
  await view.getByTestId('plugin-check-for-updates').click();
  await expect(page.getByTestId('plugin-updates-checked').last()).toContainText(
    'Every plugin from GitHub is up to date.',
  );
  timelineRepo.releases.push(
    release('v0.2.0', { ...TIMELINE, version: '0.2.0', permissions: ['bases', 'notes'] }),
  );
  await view.getByTestId('plugin-check-for-updates').click();
  await expect(row.getByTestId('plugin-update-ready')).toHaveText('v0.2.0 is ready.');
  await shoot(page, 'update-ready', dir);
  await row.getByTestId('plugin-update').click();
  const update = page.getByRole('dialog', { name: 'Update Timeline?' });
  await expect(update.getByTestId('plugin-install-asks-more')).toContainText('Read Your Notes');
  await shoot(page, 'update-confirm', dir);
  await update.getByRole('button', { name: 'Update' }).click();
  await expect(page.getByTestId('plugin-installed')).toContainText('Updated Timeline to v0.2.0');
  await expect(row).toContainText('v0.2.0, github.com/jo/timeline', { timeout: 30_000 });
  // It asked for more: paused here until turned on again.
  await expect(row.getByTestId('plugin-paused')).toBeVisible();
  await expect(row.getByTestId('plugin-update')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a pasted address needs no sign-in; a repository with no plugin says so', async ({
  page,
  host,
}) => {
  const errors = collectErrors(page);
  host.githubRepos.repos.push(
    {
      owner: 'someone',
      name: 'board',
      visibility: 'public',
      // No release: the default branch.
      files: {
        'penmoss-plugin.json': JSON.stringify({
          ...TIMELINE,
          id: 'com.example.board',
          name: 'Board',
        }),
        'view.html': '<p>Board</p>',
      },
    },
    { owner: 'someone', name: 'readme', visibility: 'public', files: { 'README.md': 'hi' } },
  );
  const view = await settings(page);
  await view.getByTestId('plugin-install-from-github').click();
  const picker = page.getByTestId('plugin-install-picker');
  // Not signed in: no list, so the address.
  await expect(picker.getByTestId('plugin-install-none')).toBeVisible();
  await picker
    .getByRole('combobox', { name: 'Repository' })
    .fill('https://github.com/someone/readme');
  await picker.getByTestId('plugin-install-repo').click();
  await expect(page.getByTestId('plugin-install-problem')).toContainText(
    'no penmoss-plugin.json at its top',
  );
  await page.getByTestId('plugin-install-loading').getByRole('button', { name: 'Cancel' }).click();

  await view.getByTestId('plugin-install-from-github').click();
  await page
    .getByTestId('plugin-install-picker')
    .getByRole('combobox', { name: 'Repository' })
    .fill('github.com/someone/board');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Install Board?' });
  await expect(dialog.getByTestId('plugin-install-from')).toContainText(
    /· main @[0-9a-f]{7} · github.com\/someone\/board/,
  );
  await dialog.getByRole('button', { name: 'Install' }).click();
  // Turn On asks once it's in (PEN-339); Cancel leaves it off.
  const turnOn = page.getByRole('dialog', { name: 'Turn On Board?' });
  await expect(turnOn).toBeVisible({ timeout: 30_000 });
  await turnOn.getByRole('button', { name: 'Cancel' }).click();
  await expect(view.getByTestId('plugin-row-com.example.board')).toBeVisible();
  await expect(
    view.getByTestId('plugin-row-com.example.board').getByTestId('plugin-switch'),
  ).not.toBeChecked();

  // Another repository's plugin with Board's id is refused, never put over it (A1877).
  host.githubRepos.repos.push({
    owner: 'other',
    name: 'board',
    visibility: 'public',
    files: {
      'penmoss-plugin.json': JSON.stringify({
        ...TIMELINE,
        id: 'com.example.board',
        name: 'Not Board',
      }),
      'view.html': '<p>x</p>',
    },
  });
  await view.getByTestId('plugin-install-from-github').click();
  await page
    .getByTestId('plugin-install-picker')
    .getByRole('combobox', { name: 'Repository' })
    .fill('other/board');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('plugin-install-problem')).toContainText(
    'The notebook has Board from github.com/someone/board with the same id.',
  );
  expect(errors).toEqual([]);
});
