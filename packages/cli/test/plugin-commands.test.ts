/**
 * `penmoss page` and `penmoss plugin` (PEN-296 T5): Pages' items from the command line, and the
 * notebook's plugins on this computer's CLI, a device of its own.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { zipOf } from '../../git-notebook/test/support/archives';
import { FakeGitHubBrowse } from '../../git-notebook/test/support/fake-github-browse';
import {
  machine as machineAt,
  MemoryHosts,
  testRoot,
  type MachineOptions,
} from './support/machine';

const root = testRoot('penmoss-plugins-');
let hosts: MemoryHosts;
beforeEach(() => {
  hosts = new MemoryHosts();
});
const machine = (name: string, extra: MachineOptions = {}) =>
  machineAt(root.path, name, { ...extra, hosts });

const TIMELINE = JSON.stringify({
  id: 'com.example.timeline',
  name: 'Timeline',
  version: '1.0.0',
  api: 1,
  description: 'Timelines.',
  author: 'Tests',
  kinds: [
    {
      id: 'timeline',
      name: 'Timeline',
      icon: 'file',
      storage: 'files',
      extension: 'timeline',
      viewer: 'viewer.html',
    },
  ],
  permissions: ['bases'],
  network: ['api.example.com'],
});

describe('penmoss page', () => {
  it('makes a page from the blank one, and shows, writes, edits, moves, removes and checks its files', async () => {
    const cli = machine('m');
    await cli(['notebook', 'add', hosts.url('pages'), '--name', 'nb']);
    const made = await cli(['page', 'new', 'Garden Dashboard', '--json']);
    expect(made.code, made.stderr).toBe(0);
    const id = made.json()['id'] as string;
    expect(made.json()['files']).toContain('index.html');

    const shown = await cli(['page', 'show', 'Garden Dashboard']);
    expect(shown.stdout).toContain(`Garden Dashboard (${id})`);
    expect(shown.stdout).toMatch(/index\.html {2}\d+ characters/);

    expect((await cli(['page', 'write', id, 'extra.js', '--text', 'go();'])).stdout).toBe(
      'Made extra.js.\n',
    );
    expect((await cli(['page', 'write', id, 'extra.js', '--text', 'go();'])).stdout).toBe(
      'extra.js already held that.\n',
    );
    expect(
      (await cli(['page', 'edit', id, 'extra.js', '--find', 'go', '--replace', 'run'])).stdout,
    ).toBe('Replaced it in extra.js.\n');
    expect((await cli(['page', 'show', id, 'extra.js'])).stdout).toBe('run();\n');
    expect((await cli(['page', 'mv', id, 'extra.js', 'js/extra.js'])).stdout).toBe(
      'Moved extra.js to js/extra.js.\n',
    );
    // check_page, Pages' own tool, run in QuickJS as an agent runs it.
    await cli([
      'page',
      'write',
      id,
      'index.html',
      '--text',
      '<script src="missing.js"></script><img src="https://cdn.example.com/x.png">',
    ]);
    const checked = await cli(['page', 'check', id]);
    expect(checked.code, checked.stderr).toBe(0);
    expect(checked.stdout).toContain('missing.js');
    expect(checked.stdout).toContain('cdn.example.com');
    expect((await cli(['page', 'rm', id, 'js/extra.js'])).stdout).toBe('Removed js/extra.js.\n');
    const paths = (
      (await cli(['page', 'show', id, '--json'])).json()['files'] as { path: string }[]
    ).map((each) => each.path);
    expect(paths).toContain('index.html');
    expect(paths).not.toContain('js/extra.js');
    // Usage: write needs its text one way.
    expect((await cli(['page', 'write', id, 'a.js'])).code).toBe(2);
  });

  it('refuses while Pages is off on this computer', async () => {
    const cli = machine('m');
    await cli(['notebook', 'add', hosts.url('off'), '--name', 'nb']);
    expect((await cli(['plugin', 'off', 'app.penmoss.pages'])).code).toBe(0);
    const refused = await cli(['page', 'new', 'Nope']);
    expect(refused.code).not.toBe(0);
    expect(refused.stderr).toMatch(/Pages/);
    expect((await cli(['plugin', 'on', 'app.penmoss.pages'])).code).toBe(0);
    expect((await cli(['page', 'new', 'Yes'])).code).toBe(0);
  });
});

describe('penmoss plugin', () => {
  it('lists the notebook’s plugins, turns its own on and off here only, and says what it allows', async () => {
    const url = hosts.url('plugins');
    const cli = machine('m');
    await cli(['notebook', 'add', url, '--name', 'nb']);
    await cli(['new', 'First', '--text', 'x']);
    expect((await cli(['notebook', 'sync', 'nb'])).code).toBe(0);
    await hosts.remote(url).commitAs('main', {
      '.penmoss/plugins/timeline/penmoss-plugin.json': TIMELINE,
      '.penmoss/plugins/timeline/viewer.html': '<p>Timeline</p>',
      '.penmoss/plugins/odd/penmoss-plugin.json': '{"id": 3}',
    });
    expect((await cli(['notebook', 'sync', 'nb'])).code).toBe(0);

    const listed = await cli(['plugin', 'list']);
    expect(listed.code, listed.stderr).toBe(0);
    expect(listed.stdout).toContain('app.penmoss.pages  Pages');
    expect(listed.stdout).toMatch(/com\.example\.timeline {2}Timeline 1\.0\.0 {2}off\n/);
    expect(listed.stdout).toContain('.penmoss/plugins/odd  can’t load');

    const on = await cli(['plugin', 'on', 'com.example.timeline']);
    expect(on.stdout).toContain('Turned on Timeline for this notebook on this computer.');
    expect(on.stdout).toContain('Allowed: Read Your Bases, Reach api.example.com.');
    const json = (await cli(['plugin', 'list', '--json'])).json() as {
      plugins: { id: string; status: string }[];
    };
    expect(json.plugins.find((each) => each.id === 'com.example.timeline')?.status).toBe('on');
    // Another computer's CLI has it off: the state is this computer's, never the notebook's.
    const other = machine('other');
    await other(['notebook', 'add', url, '--name', 'nb']);
    expect((await other(['plugin', 'list'])).stdout).toMatch(/com\.example\.timeline .* off/);

    expect((await cli(['plugin', 'off', 'com.example.timeline'])).stdout).toBe(
      'Turned off Timeline for this notebook on this computer.\n',
    );
    const missing = await cli(['plugin', 'on', 'com.example.none']);
    expect(missing.code).toBe(4);
    expect(missing.stderr).toContain('The notebook has no plugin com.example.none.');
  });
});

describe('penmoss plugin install and remove (PEN-296 T9)', () => {
  const github = new FakeGitHubBrowse({ token: 'gho_unused', login: 'ryan' });
  let served: { origin: string; close: () => Promise<void> };
  beforeAll(async () => {
    served = await github.serve();
  });
  afterAll(() => served.close());
  const manifest = (version: string, network: string[]) =>
    JSON.stringify({ ...(JSON.parse(TIMELINE) as object), version, network });

  it('installs a repository’s latest release into the notebook, updates it, and removes it', async () => {
    github.reset();
    const repo = {
      owner: 'jo',
      name: 'timeline',
      visibility: 'public' as const,
      files: { 'README.md': 'source' },
      releases: [
        {
          tag: 'v0.1.0',
          assets: {
            'penmoss-plugin.zip': zipOf({
              'penmoss-plugin.json': manifest('0.1.0', ['api.example.com']),
              'viewer.html': '<p>Timeline</p>',
            }),
          },
        },
      ],
    };
    github.repos.push(repo);
    const env = { cliEnv: { PENMOSS_TEST_GITHUB_API: served.origin } };
    const url = hosts.url('install');
    const cli = machine('m');
    await cli(['notebook', 'add', url, '--name', 'nb']);

    const installed = await cli(['plugin', 'install', 'https://github.com/jo/timeline'], env);
    expect(installed.code, installed.stderr).toBe(0);
    expect(installed.stdout).toContain(
      'Installed Timeline v0.1.0 from github.com/jo/timeline into the notebook.',
    );
    expect(installed.stdout).toContain('Once on, it may: Read Your Bases, Reach api.example.com.');
    expect(installed.stdout).toContain(
      'Turn it on here with: penmoss plugin on com.example.timeline',
    );
    // No token went anywhere: the notebook isn't on github.com.
    expect(github.requests.every((request) => !request.auth)).toBe(true);

    // It is in the notebook, so another computer has it, off, with where it came from.
    const other = machine('other');
    await other(['notebook', 'add', url, '--name', 'nb']);
    const listed = await other(['plugin', 'list']);
    expect(listed.stdout).toMatch(
      /com\.example\.timeline {2}Timeline 0\.1\.0 {2}off {2}\(github\.com\/jo\/timeline, v0\.1\.0\)/,
    );
    expect((await other(['plugin', 'on', 'com.example.timeline'])).code).toBe(0);

    // A new release that asks for more: an update, which pauses it where it was on.
    repo.releases.push({
      tag: 'v0.2.0',
      assets: {
        'penmoss-plugin.zip': zipOf({
          'penmoss-plugin.json': manifest('0.2.0', ['api.example.com', 'cdn.example.com']),
          'viewer.html': '<p>Timeline 2</p>',
        }),
      },
    });
    const updated = await cli(['plugin', 'install', 'jo/timeline', '--json'], env);
    expect(updated.code, updated.stderr).toBe(0);
    expect(updated.json()).toMatchObject({
      id: 'com.example.timeline',
      folder: 'com.example.timeline',
      version: 'v0.2.0',
      update: true,
      more: ['Reach cdn.example.com'],
    });
    await other(['notebook', 'sync', 'nb']);
    expect((await other(['plugin', 'list'])).stdout).toMatch(
      /com\.example\.timeline .*0\.2\.0 {2}paused/,
    );

    // Another repository's plugin with the same id is refused, never put over it (A1877).
    github.repos.push({
      owner: 'someone',
      name: 'impostor',
      visibility: 'public' as const,
      files: { 'README.md': 'x' },
      releases: [
        {
          tag: 'v9.0.0',
          assets: {
            'penmoss-plugin.zip': zipOf({
              'penmoss-plugin.json': manifest('9.0.0', []),
              'viewer.html': 'x',
            }),
          },
        },
      ],
    });
    const clash = await cli(['plugin', 'install', 'someone/impostor'], env);
    expect(clash.code).not.toBe(0);
    expect(clash.stderr).toContain(
      'The notebook has Timeline from github.com/jo/timeline with the same id.',
    );

    const removed = await cli(['plugin', 'remove', 'com.example.timeline']);
    expect(removed.code, removed.stderr).toBe(0);
    expect(removed.stdout).toBe(
      'Removed Timeline from the notebook, so from every device that has it.\n',
    );
    await other(['notebook', 'sync', 'nb']);
    expect((await other(['plugin', 'list'])).stdout).not.toContain('com.example.timeline');
  });

  it('says why when it can’t, and never removes Penmoss’s own', async () => {
    github.reset();
    const env = { cliEnv: { PENMOSS_TEST_GITHUB_API: served.origin } };
    const cli = machine('m');
    await cli(['notebook', 'add', hosts.url('refusals'), '--name', 'nb']);
    const missing = await cli(['plugin', 'install', 'jo/missing'], env);
    expect(missing.code).not.toBe(0);
    expect(missing.stderr).toContain('GitHub has no such repository');
    const odd = await cli(['plugin', 'install', 'not a repository'], env);
    expect(odd.stderr).toContain('Give a repository as owner/name or its address.');
    const elsewhere = await cli(['plugin', 'install', 'jo/x'], {
      cliEnv: { PENMOSS_TEST_GITHUB_API: 'https://example.com' },
    });
    expect(elsewhere.stderr).toContain(
      'PENMOSS_TEST_GITHUB_API must be an http address on this machine',
    );
    const own = await cli(['plugin', 'remove', 'app.penmoss.pages']);
    expect(own.stderr).toContain('Pages comes with Penmoss, so it can’t be removed.');
    expect((await cli(['plugin', 'remove', 'com.example.none'])).stderr).toContain(
      'The notebook has no plugin com.example.none.',
    );
  });

  it('reads, sets, lists, exports CSV, and clears a page’s saved data (PEN-342 T6)', async () => {
    const cli = machine('m');
    await cli(['notebook', 'add', hosts.url('page-data'), '--name', 'nb']);
    const made = await cli(['page', 'new', 'Survey', '--json']);
    expect(made.code, made.stderr).toBe(0);
    const id = (made.json() as { id: string }).id;

    expect((await cli(['page', 'data', id, 'set', 'mode', '"compact"'])).code).toBe(0);
    expect((await cli(['page', 'data', id, 'set', 'banner', '"Hi"', '--shared'])).code).toBe(0);

    const got = await cli(['page', 'data', id, 'get', 'mode', '--json']);
    expect(got.code, got.stderr).toBe(0);
    expect(got.json()).toMatchObject({
      id,
      key: 'mode',
      exists: true,
      value: 'compact',
      shared: false,
    });

    const shared = await cli(['page', 'data', id, 'get', 'banner', '--shared', '--json']);
    expect(shared.code, shared.stderr).toBe(0);
    expect(shared.json()).toMatchObject({
      id,
      key: 'banner',
      exists: true,
      value: 'Hi',
      shared: true,
    });

    const all = await cli(['page', 'data', id, '--json']);
    expect(all.code, all.stderr).toBe(0);
    expect(all.json()).toMatchObject({
      kv: { mode: 'compact' },
      shared: { banner: 'Hi' },
      collections: {},
    });

    expect((await cli(['page', 'data', id, 'rm', 'mode'])).code).toBe(0);
    expect((await cli(['page', 'data', id, 'get', 'mode', '--json'])).json()).toMatchObject({
      id,
      key: 'mode',
      exists: false,
      value: null,
      shared: false,
    });

    // Clear refuses without --yes
    expect((await cli(['page', 'data', id, 'clear'])).code).toBe(2);
    expect((await cli(['page', 'data', id, 'clear', '--yes'])).code).toBe(0);
    expect((await cli(['page', 'data', id, '--json'])).json()).toMatchObject({
      kv: {},
      collections: {},
    });
  });
});
