/**
 * Install from GitHub (PEN-296 T9): a repository's latest release's `penmoss-plugin.zip`, else its
 * default branch, unpacked into a plug-in's folder with where it came from; the token never
 * leaves the API; at most 20 MB, counted before anything is inflated.
 */
import { describe, expect, it } from 'vitest';
import { PluginRegistry } from '@penmoss/plugins/registry';
import {
  installClash,
  isNewer,
  originVersion,
  parseOrigin,
  parseRepo,
} from '@penmoss/plugins/origin';
import { GitHubBrowse, type BrowseFetch, type PluginOffer } from '../src/github-browse';
import { unpackPlugin } from '../src/plugin-archive';
import { tarGzOf, zipOf } from './support/archives';
import { FakeGitHubBrowse } from './support/fake-github-browse';

const TOKEN = 'gho_test';
const manifest = {
  id: 'com.example.timeline',
  name: 'Timeline',
  version: '0.1.0',
  api: 1,
  description: 'Timelines.',
  author: 'Example',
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
  network: ['api.example.com'],
};
const PLUGIN = {
  'penmoss-plugin.json': JSON.stringify(manifest),
  'view.html': '<script src="js/app.js"></script>',
  'js/app.js': 'console.log("hi")',
};
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

function setUp() {
  const github = new FakeGitHubBrowse({ token: TOKEN, login: 'ryan' });
  const browse = new GitHubBrowse({ fetch: github.fetch, api: github.base });
  return { github, browse };
}

async function install(browse: GitHubBrowse, token: string | null, repo: string) {
  const offer = await browse.pluginOffer(token, repo);
  if (!offer.ok) return offer;
  return browse.plugin(token, offer.value);
}

describe('Install from GitHub (PEN-296 T9)', () => {
  it('takes the latest release’s penmoss-plugin.zip, and never sends the token to the download', async () => {
    const { github, browse } = setUp();
    github.repos.push({
      owner: 'jo',
      name: 'timeline',
      files: { 'README.md': 'source' },
      releases: [
        { tag: 'v0.1.0', assets: { 'penmoss-plugin.zip': zipOf({ 'penmoss-plugin.json': '{}' }) } },
        {
          tag: 'v0.2.0',
          assets: { 'notes.txt': new Uint8Array(1), 'penmoss-plugin.zip': zipOf(PLUGIN) },
        },
      ],
    });
    const offer = await browse.pluginOffer(TOKEN, 'https://github.com/jo/timeline.git');
    expect(offer).toMatchObject({
      ok: true,
      value: {
        origin: { repo: 'jo/timeline', release: 'v0.2.0', branch: null, commit: null },
        archive: { kind: 'zip' },
      },
    });
    const got = await browse.plugin(TOKEN, (offer as { value: PluginOffer }).value);
    if (!got.ok) throw new Error(got.error.message);
    expect(got.value.manifest.id).toBe('com.example.timeline');
    expect([...got.value.files.keys()].sort()).toEqual([
      'js/app.js',
      'penmoss-origin.json',
      'penmoss-plugin.json',
      'view.html',
    ]);
    expect(parseOrigin(text(got.value.files.get('penmoss-origin.json')))).toEqual({
      repo: 'jo/timeline',
      release: 'v0.2.0',
      branch: null,
      commit: null,
    });
    // The API calls were signed in; the download they redirected to wasn't (the fake refuses one).
    const downloads = github.requests.filter((r) => r.path.startsWith('/download/'));
    expect(downloads.map((r) => r.auth)).toEqual([null]);
    expect(
      github.requests
        .filter((r) => !downloads.includes(r))
        .every((r) => r.auth === `Bearer ${TOKEN}`),
    ).toBe(true);
  });

  it('takes the plug-in from the zip’s one top folder, deflated or stored', async () => {
    const nested = Object.fromEntries(
      Object.entries(PLUGIN).map(([path, body]) => [`timeline-0.2/${path}`, body]),
    );
    for (const store of [false, true]) {
      const unpacked = await unpackPlugin(
        { kind: 'zip', bytes: zipOf({ ...nested, '__MACOSX/._x': 'x' }, { store }) },
        { repo: 'jo/timeline', release: 'v1', branch: null, commit: null },
      );
      if (!unpacked.ok) throw new Error(unpacked.error.message);
      expect(text(unpacked.value.files.get('js/app.js'))).toBe('console.log("hi")');
      expect(unpacked.value.files.has('__MACOSX/._x')).toBe(false);
    }
  });

  it('takes the default branch when there is no release with the zip, leaving hidden files out', async () => {
    const { github, browse } = setUp();
    github.repos.push({
      owner: 'jo',
      name: 'board',
      visibility: 'public',
      defaultBranch: 'trunk',
      files: { ...PLUGIN, '.github/workflows/ci.yml': 'on: push', '.gitignore': 'x' },
      releases: [{ tag: 'v1', assets: { 'other.zip': new Uint8Array(3) } }],
    });
    // A public repository needs no sign-in.
    const got = await install(browse, null, 'jo/board');
    if (!got.ok) throw new Error(got.error.message);
    expect([...got.value.files.keys()].sort()).toEqual([
      'js/app.js',
      'penmoss-origin.json',
      'penmoss-plugin.json',
      'view.html',
    ]);
    expect(got.value.origin).toMatchObject({ repo: 'jo/board', release: null, branch: 'trunk' });
    expect(originVersion(got.value.origin)).toMatch(/^trunk @[0-9a-f]{7}$/);
  });

  it('says why when it can’t: no repository, no plug-in, a bad manifest, Penmoss’s own id', async () => {
    const { github, browse } = setUp();
    github.repos.push(
      { owner: 'jo', name: 'secret', files: PLUGIN },
      { owner: 'jo', name: 'empty', visibility: 'public', files: { 'README.md': 'no plug-in' } },
      {
        owner: 'jo',
        name: 'bad',
        visibility: 'public',
        files: { 'penmoss-plugin.json': JSON.stringify({ ...manifest, kinds: 'nope' }) },
      },
      {
        owner: 'jo',
        name: 'ours',
        visibility: 'public',
        files: { 'penmoss-plugin.json': JSON.stringify({ ...manifest, id: 'app.penmoss.pages' }) },
      },
    );
    expect(await install(browse, null, 'jo/secret')).toMatchObject({
      ok: false,
      error: { reason: 'not_found' },
    });
    expect(await install(browse, null, 'not a repo')).toMatchObject({
      ok: false,
      error: { reason: 'invalid' },
    });
    expect(await install(browse, null, 'jo/empty')).toMatchObject({
      ok: false,
      error: { reason: 'no_plugin' },
    });
    const bad = await install(browse, null, 'jo/bad');
    expect(bad).toMatchObject({ ok: false, error: { reason: 'bad_plugin' } });
    expect(!bad.ok && bad.error.message).toContain('kinds');
    expect(await install(browse, null, 'jo/ours')).toMatchObject({
      ok: false,
      error: { reason: 'bad_plugin', message: 'Its id is one of Penmoss’s own.' },
    });
  });

  it('refuses over 20 MB before inflating anything', async () => {
    const big = { ...PLUGIN, 'big.bin': new Uint8Array(21 * 1024 * 1024) };
    const zip = await unpackPlugin(
      { kind: 'zip', bytes: zipOf(big) },
      { repo: 'jo/big', release: 'v1', branch: null, commit: null },
    );
    expect(zip).toMatchObject({ ok: false, error: { reason: 'too_big' } });
    const tar = await unpackPlugin(
      { kind: 'tar.gz', bytes: tarGzOf(big) },
      { repo: 'jo/big', release: null, branch: 'main', commit: 'abc' },
    );
    expect(tar).toMatchObject({ ok: false, error: { reason: 'too_big' } });
    // A release whose asset GitHub says is too big isn't downloaded at all.
    const { github, browse } = setUp();
    github.repos.push({
      owner: 'jo',
      name: 'huge',
      visibility: 'public',
      files: PLUGIN,
      releases: [{ tag: 'v1', assets: { 'penmoss-plugin.zip': new Uint8Array(21 * 1024 * 1024) } }],
    });
    expect(await browse.pluginOffer(null, 'jo/huge')).toMatchObject({
      ok: false,
      error: { reason: 'too_big' },
    });
  });

  it('Check for Updates: a newer release or commit is newer; the same one isn’t', async () => {
    const { github, browse } = setUp();
    const repo = {
      owner: 'jo',
      name: 'timeline',
      visibility: 'public' as const,
      files: PLUGIN as Record<string, string>,
      releases: [{ tag: 'v0.1.0', assets: { 'penmoss-plugin.zip': zipOf(PLUGIN) } }],
    };
    github.repos.push(repo);
    const first = await browse.pluginOffer(null, 'jo/timeline');
    if (!first.ok) throw new Error(first.error.message);
    const installed = first.value.origin;
    const again = await browse.pluginOffer(null, 'jo/timeline');
    expect(again.ok && isNewer(installed, again.value.origin)).toBe(false);
    repo.releases.push({ tag: 'v0.2.0', assets: { 'penmoss-plugin.zip': zipOf(PLUGIN) } });
    const later = await browse.pluginOffer(null, 'jo/timeline');
    expect(later.ok && isNewer(installed, later.value.origin)).toBe(true);
    // A branch's: its commit.
    const branch = { repo: 'jo/b', release: null, branch: 'main', commit: 'a' };
    expect(isNewer(branch, { ...branch, commit: 'a' })).toBe(false);
    expect(isNewer(branch, { ...branch, commit: 'b' })).toBe(true);
    expect(isNewer(branch, { ...branch, release: 'v1' })).toBe(true);
  });

  it('reads a repository as typed or pasted, and lists a plug-in with where it came from', () => {
    for (const input of [
      'jo/timeline',
      ' github.com/jo/timeline ',
      'https://github.com/jo/timeline',
      'https://github.com/jo/timeline.git',
      'https://github.com/jo/timeline/releases/tag/v1',
      'git@github.com:jo/timeline.git',
    ]) {
      expect(parseRepo(input), input).toBe('jo/timeline');
    }
    for (const input of ['', 'jo', 'https://gitlab.com/jo/timeline', 'jo/..', '-jo/x']) {
      expect(parseRepo(input), input).toBeNull();
    }
    const origin = '{"repo":"jo/timeline","release":"v1","branch":null,"commit":null}';
    const registry = new PluginRegistry(
      [],
      [{ folder: 'com.example.timeline', manifest: JSON.stringify(manifest), origin }],
      {},
    );
    expect(registry.plugins[0]).toMatchObject({
      status: 'off',
      origin: { repo: 'jo/timeline', release: 'v1' },
    });
  });

  it('stops reading a download with no length once it passes 20 MB', async () => {
    const github = new FakeGitHubBrowse({ token: TOKEN, login: 'ryan' });
    github.repos.push({ owner: 'jo', name: 'big', visibility: 'public', files: { 'a.md': 'a' } });
    // codeload's tarballs come chunked, with no length: this one would never end.
    let pulled = 0;
    const endless: BrowseFetch = async (url, init) => {
      if (!url.includes('/download/')) return github.fetch(url, init);
      return {
        status: 200,
        headers: { get: () => null },
        json: () => Promise.reject(new Error('bytes')),
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += 65_536;
            controller.enqueue(new Uint8Array(65_536));
          },
        }),
      };
    };
    const browse = new GitHubBrowse({ fetch: endless, api: github.base });
    const got = await install(browse, null, 'jo/big');
    expect(got).toMatchObject({ ok: false, error: { reason: 'too_big' } });
    expect(pulled).toBeLessThan(21 * 1024 * 1024);
  });

  it('stops inflating a tarball once its files pass 20 MB', async () => {
    // 30 files of 1 MB, a few KB packed: past 20 MB it stops, before the damaged end it'd reach.
    const files: Record<string, string> = { 'penmoss-plugin.json': JSON.stringify(manifest) };
    for (let n = 0; n < 30; n++) files[`fill/${n}.txt`] = 'a'.repeat(1024 * 1024);
    const packed = tarGzOf(files, 'jo-big-0000000');
    const damaged = new Uint8Array(packed.byteLength + 64);
    damaged.set(packed.subarray(0, packed.byteLength - 8));
    damaged.fill(7, packed.byteLength - 8);
    const got = await unpackPlugin(
      { kind: 'tar.gz', bytes: damaged },
      { repo: 'jo/big', release: null, branch: 'main', commit: 'abc' },
    );
    expect(got).toMatchObject({ ok: false, error: { reason: 'too_big' } });
  });

  it('installs over a plug-in only from the same repository (A1877)', () => {
    const from = (repo: string) => ({ repo, release: 'v1', branch: null, commit: null });
    const timeline = {
      shipped: false,
      manifest: { name: 'Timeline' },
      origin: from('jo/timeline'),
    };
    expect(installClash(undefined, from('jo/timeline'))).toBeNull();
    expect(installClash(timeline, from('Jo/Timeline'))).toBeNull();
    expect(installClash(timeline, from('someone/impostor'))).toBe(
      'The notebook has Timeline from github.com/jo/timeline with the same id. Remove it to install this one.',
    );
    expect(installClash({ shipped: false, manifest: { name: 'Board' } }, from('jo/board'))).toBe(
      'The notebook has Board, added without GitHub, with the same id. Remove it to install this one.',
    );
    expect(installClash({ shipped: true, manifest: { name: 'Pages' } }, from('jo/pages'))).toBe(
      'Pages comes with Penmoss: its id is taken.',
    );
  });
});
