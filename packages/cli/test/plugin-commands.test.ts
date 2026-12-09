/**
 * `penmoss page` and `penmoss plugin` (PEN-296 T5): Pages' items from the command line, and the
 * notebook's plug-ins on this computer's CLI, a device of its own.
 */
import { beforeEach, describe, expect, it } from 'vitest';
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
  it('lists the notebook’s plug-ins, turns its own on and off here only, and says what it allows', async () => {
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
    expect(missing.stderr).toContain('The notebook has no plug-in com.example.none.');
  });
});
