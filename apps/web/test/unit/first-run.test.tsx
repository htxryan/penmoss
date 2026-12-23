// @vitest-environment happy-dom
/**
 * The first run (T59, A1030; Ryan's review of #192, findings 2–4, First Run C): with no git
 * notebook on this Mac the app has nothing to open, so the window shows the first run, one step
 * per screen. Once a notebook is set up (its first sync done), the app opens it; its views are
 * mounted only then, with a root and a Journal notebook.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DesktopGitHubBrowse,
  GitAddResult,
  GitAnswer,
  GitHubAnswer,
  GitHubRepo,
  GitNotebookInfo,
  HostGitManage,
  HostNotebookList,
  PenmossDesktop,
  RepoFolders,
  RepoList,
} from '@penmoss/host-api';
import type { GitSyncStatus } from '../../src/sources/engine-host';
import { AddNotebook, FirstRunGate } from '../../src/first-run/FirstRun';
import { nameFromRepo, repoNameOf } from '@penmoss/core/repo-names';
import { SourcesProvider } from '../../src/sources/context';
import { useSourcesState } from '../../src/sources/hooks';
import { Sources } from '../../src/sources/registry';
import type { GitSource } from '../../src/sources/git-source';
import { addSampleNotes } from '../../src/first-run/sample-notes';

// The sample notes, watched: the first run writes them, Add Notebook (A1562) never does.
vi.mock(import('../../src/first-run/sample-notes'), async (original) => {
  const real = await original();
  return { ...real, addSampleNotes: vi.fn(real.addSampleNotes) };
});

const info = (notebookId: string): GitNotebookInfo => ({
  localId: `${notebookId}-local`,
  notebookId,
  name: `Notebook ${notebookId}`,
  create: false,
  remote: 'git@github.com:me/notes.git',
  repository: 'github.com/me/notes',
  host: 'github.com',
  branch: 'main',
  dir: '',
  pushDelayS: 30,
  pullEveryMin: 5,
  sign: false,
  author: null,
  hasToken: false,
  filterIgnored: false,
});

const repo = (name: string, extra: Partial<GitHubRepo> = {}): GitHubRepo => ({
  fullName: `ryan/${name}`,
  owner: 'ryan',
  name,
  visibility: 'private',
  defaultBranch: 'main',
  cloneUrl: `https://github.com/ryan/${name}.git`,
  pushedAt: '2026-11-06T10:00:00Z',
  canPush: true,
  empty: false,
  ...extra,
});

/** Main's GitHub calls, answering as `options` say. */
function github(
  options: {
    repos?: GitHubAnswer<RepoList>;
    /** By `owner/name`, or `owner/name@branch` for another branch's (A1621). */
    folders?: Record<string, RepoFolders>;
    /** Each repository's branches (A1621); left out, only its default, so Pick Branch goes on. */
    branches?: Record<string, readonly string[]>;
  } = {},
) {
  const calls: unknown[][] = [];
  const browse: DesktopGitHubBrowse = {
    repos: () => {
      calls.push(['repos']);
      return Promise.resolve(
        options.repos ?? { ok: true, via: 'git', value: { repos: [], more: false } },
      );
    },
    folders: (fullName, branch) => {
      calls.push(['folders', fullName, branch]);
      return Promise.resolve({
        ok: true,
        via: 'git',
        value: options.folders?.[`${fullName}@${branch}`] ??
          options.folders?.[fullName] ?? {
            empty: false,
            truncated: false,
            folders: [{ path: '', notebook: null }],
          },
      });
    },
    branches: (fullName, defaultBranch) => {
      calls.push(['branches', fullName, defaultBranch]);
      return Promise.resolve({
        ok: true,
        via: 'git',
        value: options.branches?.[fullName] ?? [defaultBranch],
      });
    },
    owners: () =>
      Promise.resolve({
        ok: true,
        via: 'git',
        value: [
          { login: 'ryan', kind: 'user' },
          { login: 'acme', kind: 'org' },
        ],
      }),
    create: (owner, name) => {
      calls.push(['create', owner.login, name]);
      return Promise.resolve(
        name === 'used'
          ? {
              ok: false,
              error: { reason: 'exists', message: 'ryan/used is there already.' },
            }
          : { ok: true, via: 'git', value: repo(name, { empty: true }) },
      );
    },
  };
  return { browse, calls };
}

/** The Mac's git, with no notebook until `add` makes one, and a GitHub stand-in. */
function macGit(browse: DesktopGitHubBrowse = github().browse) {
  const listed: GitNotebookInfo[] = [];
  const listeners = new Set<() => void>();
  const add = vi.fn(
    (input: {
      readonly remote: string;
      readonly dir: string;
      readonly name?: string;
    }): Promise<GitAnswer<GitAddResult> | null> => {
      if (input.remote.includes('kept')) {
        const notebook = { ...info('NB1'), name: 'Kept', dir: input.dir };
        listed.push(notebook);
        return Promise.resolve({ ok: true, value: { kind: 'added', notebook, created: false } });
      }
      if (!input.name) return Promise.resolve({ ok: true, value: { kind: 'needs-name' } });
      const notebook = { ...info('NB1'), name: input.name, create: true };
      listed.push(notebook);
      for (const listener of listeners) listener();
      return Promise.resolve({ ok: true, value: { kind: 'added', notebook, created: true } });
    },
  );
  const git: HostNotebookList = {
    list: vi.fn(() => Promise.resolve([...listed])),
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const gitManage: HostGitManage = { add };
  return { git, gitManage, github: browse, add };
}

/** A sync feed the test drives: the notebook's first sync, as its engine would tell it. */
function feed() {
  const listeners = new Set<() => void>();
  let status = { phase: 'starting', detail: null } as unknown as GitSyncStatus;
  return {
    feed: {
      get status() {
        return status;
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    set(phase: GitSyncStatus['phase'], detail: string | null = null) {
      status = { ...status, phase, detail };
      for (const listener of listeners) listener();
    },
  };
}

/** A sync feed whose first sync has landed. */
function synced() {
  const done = feed();
  done.set('synced');
  return done;
}

/**
 * A notebook source as the app would make it (its engine is not this test's): its first sync
 * landed unless `sync` tells it.
 */
const fakeSource =
  (sync?: ReturnType<typeof feed>, syncNow = vi.fn()) =>
  (each: GitNotebookInfo) =>
    ({
      id: each.notebookId,
      name: each.name,
      info: each,
      feed: (sync ?? synced()).feed,
      syncNow,
      notes: { knows: () => false, list: () => [], onStored: () => () => undefined },
      start: () => undefined,
      stop: () => undefined,
      setInfo: () => undefined,
      storedElsewhere: () => Promise.resolve(),
    }) as unknown as GitSource;

/** What the app shows once open: its Journal notebook, never missing. */
function TheApp() {
  return <p data-testid="the-app">{useSourcesState().journal.id}</p>;
}

/**
 * The list's view, as the repository tree's IntersectionObserver sees it (happy-dom's never
 * answers): `near` says which rows are in or near the view; `scrolled` tells the tree again.
 */
let near: (row: Element) => boolean = () => true;
const observers = new Set<SeeingObserver>();
class SeeingObserver {
  readonly targets = new Set<Element>();
  constructor(private readonly callback: IntersectionObserverCallback) {
    observers.add(this);
  }
  tell(targets: Iterable<Element>) {
    const entries = [...targets].map((target) => ({ target, isIntersecting: near(target) }));
    this.callback(entries as unknown as IntersectionObserverEntry[], this as never);
  }
  observe(target: Element) {
    this.targets.add(target);
    queueMicrotask(() => {
      if (this.targets.has(target)) this.tell([target]);
    });
  }
  unobserve(target: Element) {
    this.targets.delete(target);
  }
  disconnect() {
    this.targets.clear();
    observers.delete(this);
  }
  takeRecords() {
    return [];
  }
}
const scrolled = () =>
  act(() => {
    for (const observer of observers) observer.tell(observer.targets);
  });

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  near = () => true;
  vi.mocked(addSampleNotes).mockClear();
  vi.stubGlobal('IntersectionObserver', SeeingObserver);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(window, 'penmossDesktop');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function render(sources: Sources, capture = false) {
  const gate = (
    <FirstRunGate capture={capture}>
      <TheApp />
    </FirstRunGate>
  );
  act(() => root.render(<SourcesProvider sources={sources}>{gate}</SourcesProvider>));
}

const $ = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const $$ = (testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const screen = () => host.querySelector('[data-screen]')?.getAttribute('data-screen');

async function type(testId: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  if (!input) throw new Error(`no ${testId}`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

/** Clicks a button; one that submits a form submits it (Return in its fields does the same). */
async function press(target: string | HTMLElement) {
  const button = typeof target === 'string' ? $(target) : target;
  if (!button) throw new Error(`no ${typeof target === 'string' ? target : 'button'}`);
  const form = button.getAttribute('form');
  await act(async () => {
    if (form) (document.getElementById(form) as HTMLFormElement).requestSubmit();
    else button.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await settle();
}

/** Picks a radio choice (its row's input). */
async function choose(testId: string) {
  const input = $(testId)?.querySelector('input');
  if (!input) throw new Error(`no ${testId}`);
  act(() => input.click());
  await settle();
}

async function start(browse?: DesktopGitHubBrowse, sync?: ReturnType<typeof feed>) {
  const made = macGit(browse);
  Object.assign(window, {
    penmossDesktop: {
      git: made.git,
      gitManage: made.gitManage,
      github: made.github,
    } as unknown as PenmossDesktop,
  });
  const sources = new Sources({ git: made.git, makeGit: fakeSource(sync) });
  await sources.load();
  render(sources);
  return made;
}

describe('the first run (A1030, First Run C)', () => {
  it('waits while the list is read, without mounting the app', () => {
    const { git } = macGit();
    const sources = new Sources({ git, makeGit: fakeSource() });
    render(sources);
    expect(host.textContent).toContain('Opening Penmoss…');
    expect($('the-app')).toBeNull();
    expect($('first-run')).toBeNull();
  });

  it('welcomes in a line, then one step per screen, with Back', async () => {
    await start();
    expect($('first-run')).not.toBeNull();
    expect($('the-app')).toBeNull();
    // The welcome is short (finding 2): one heading, one line, Get Started.
    expect(screen()).toBe('welcome');
    expect(host.querySelector('h2')?.textContent).toBe('Welcome to Penmoss');
    expect(document.activeElement).toBe(host.querySelector('h2'));
    expect($('first-run-welcome')!.querySelector('.fr-lead')?.textContent).toBe(
      'Notes in a git repository you own. Three short steps and you’re writing.',
    );
    expect($('first-run-back')).toBeNull();
    await press('first-run-start');
    expect(screen()).toBe('goal');
    expect(host.textContent).toContain('Step 1 of 3');
    expect(host.querySelector('h2')?.textContent).toBe('Create or Open Notebook');
    await press('first-run-back');
    expect(screen()).toBe('welcome');
  });

  it('Paste a URL: a new notebook is a pasted address, named, then the app opens it', async () => {
    const { add } = await start();
    await press('first-run-start');
    await press('first-run-continue');
    await choose('first-run-way-url');
    await press('first-run-continue');
    expect(screen()).toBe('url');
    expect(host.textContent).toContain('Step 2 of 3');
    await type('first-run-url-input', 'git@github.com:me/field-notes.git');
    await press('first-run-continue');
    // It holds no notebook: name the new one, offered from the repository's name.
    expect(screen()).toBe('name');
    expect(host.textContent).toContain('Step 3 of 3');
    expect($('first-run-name-input')).toHaveProperty('value', 'Field Notes');
    expect($('first-run-place')!.textContent).toContain('git@github.com:me/field-notes.git');
    expect($('first-run-place')!.textContent).toContain('Root');
    await type('first-run-name-input', 'Journal');
    await press('first-run-make');
    await vi.waitFor(() => expect($('the-app')?.textContent).toBe('NB1'));
    expect($('first-run')).toBeNull();
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({ remote: 'git@github.com:me/field-notes.git', name: 'Journal' }),
    ); // A notebook made on the first run starts with the sample notes.
    expect(addSampleNotes).toHaveBeenCalledTimes(1);
  });

  it('says what git refused, in place, and Try Again asks again', async () => {
    const { add } = await start();
    add.mockResolvedValueOnce({
      ok: false,
      error: { code: 'auth', message: 'The host refused the sign-in.', hostMessage: 'denied' },
    } as never);
    await press('first-run-start');
    await press('first-run-continue');
    await choose('first-run-way-url');
    await press('first-run-continue');
    await type('first-run-url-input', 'git@example.com:me/notes.git');
    await press('first-run-continue');
    expect($('first-run-url-problem')?.textContent).toBe(
      'The host refused the sign-in. The host said: denied',
    );
    expect($('first-run-continue')?.textContent).toBe('Try Again');
    await press('first-run-continue');
    expect(screen()).toBe('name');
  });

  it('with git missing, says Penmoss needs git', async () => {
    const { add } = await start();
    add.mockResolvedValueOnce({
      ok: false,
      error: { code: 'git_missing', message: 'git is not installed.' },
    } as never);
    await press('first-run-start');
    await press('first-run-continue');
    await choose('first-run-way-url');
    await press('first-run-continue');
    await type('first-run-url-input', 'git@example.com:me/notes.git');
    await press('first-run-continue');
    expect(screen()).toBe('git-missing');
    expect(host.textContent).toContain('xcode-select --install');
    await press('first-run-retry');
    expect(screen()).toBe('url');
  });

  it('an address that holds a notebook opens it, with no name asked', async () => {
    const { add } = await start();
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    // Your repositories, then Paste a URL Instead.
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await press('first-run-url-instead');
    await type('first-run-url-input', 'git@github.com:me/kept.git');
    await press('first-run-continue');
    await vi.waitFor(() => expect($('the-app')?.textContent).toBe('NB1'));
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0]![0]).not.toHaveProperty('name');
  });

  it('Create New Repo names the repository after the notebook, owner as words, then makes it', async () => {
    const { browse, calls } = github();
    const { add } = await start(browse);
    await press('first-run-start');
    await press('first-run-continue');
    // Pick Repository: three ways, Create New Repo first and picked.
    expect(screen()).toBe('way');
    expect($('first-run-way-create')!.textContent).toContain('Recommended');
    expect($('first-run-way-create')!.querySelector('input')).toHaveProperty('checked', true);
    await press('first-run-continue');
    expect(screen()).toBe('create');
    // The owner is words, not a disabled field; Change offers the others.
    expect($('first-run-create-owner-label')?.textContent).toBe('ryan /');
    expect($('first-run-create-owner')).toBeNull();
    expect(host.textContent).not.toContain('follows');
    await type('first-run-create-notebook', 'Work Log');
    expect($('first-run-create-repo')).toHaveProperty('value', 'work-log-notes');
    // A name GitHub has already: it says so, and offers another.
    await type('first-run-create-repo', 'used');
    await press('first-run-create-submit');
    expect($('first-run-create-taken')?.textContent).toContain('ryan/used already exists.');
    await press('first-run-create-suggest');
    expect($('first-run-create-repo')).toHaveProperty('value', 'used-2');
    await press('first-run-create-change');
    expect($('first-run-create-owner')).not.toBeNull();
    await press('first-run-create-submit');
    await vi.waitFor(() => expect($('the-app')?.textContent).toBe('NB1'));
    expect(calls).toContainEqual(['create', 'ryan', 'used-2']);
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({
        remote: 'https://github.com/ryan/used-2.git',
        dir: '',
        name: 'Work Log',
      }),
    );
  });

  it('Use Existing Repo lists repositories with their notebooks beneath; Open opens one', async () => {
    const { browse } = github({
      repos: {
        ok: true,
        via: 'git',
        value: {
          more: false,
          repos: [
            repo('kept'),
            repo('fresh', { empty: true }),
            repo('wiki', { owner: 'acme', fullName: 'acme/wiki', canPush: false }),
          ],
        },
      },
      folders: {
        'ryan/kept': {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            { path: 'work', notebook: { id: '01JBNOTEBOOK00000000000001', name: 'Work' } },
            { path: 'home', notebook: { id: '01JBNOTEBOOK00000000000002', name: 'Home' } },
          ],
        },
      },
    });
    const { add } = await start(browse);
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    const repos = $$('first-run-tree-repo');
    expect(repos.map((each) => each.dataset['repo'])).toEqual([
      'ryan/kept',
      'ryan/fresh',
      'acme/wiki',
    ]);
    // The notebooks under their repository, each with where it is; no "in " before the line.
    const notebooks = $$('first-run-notebook');
    expect(notebooks.map((each) => each.textContent)).toEqual(['Workwork/Open', 'Homehome/Open']);
    // One with no notebook stays closed; opened, it offers to start one.
    const toggles = $$('first-run-repo-toggle');
    expect(toggles.map((each) => each.getAttribute('aria-expanded'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    await press(toggles[1]!);
    expect(repos[1]!.textContent).toContain('No notebook yet');
    expect(repos[1]!.querySelector('[data-testid="first-run-start-here"]')).not.toBeNull();
    expect(repos[2]!.textContent).toContain('Read Only');
    expect($('first-run-via')?.textContent).toBe('ryan');
    // The count line is there before any filter, so typing one never moves the list.
    expect($('first-run-filter-count')?.textContent).toBe('3 repositories.');
    // The filter narrows repositories and notebooks.
    await type('first-run-filter', 'home');
    expect($$('first-run-notebook').map((each) => each.dataset['dir'])).toEqual(['home']);
    expect($('first-run-filter-count')?.textContent).toBe('1 of 3 match.');
    await press($$('first-run-notebook-open')[0]!);
    await vi.waitFor(() => expect($('the-app')?.textContent).toBe('NB1'));
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({ remote: 'https://github.com/ryan/kept.git', dir: 'home' }),
    );
    expect(add.mock.calls.at(-1)![0]).not.toHaveProperty('name');
  });

  it('with two GitHub accounts asks which, and the work one’s token goes with the notebook (A1617)', async () => {
    const { browse, calls } = github({
      repos: { ok: true, via: 'penmoss', value: { more: false, repos: [repo('kept')] } },
      folders: {
        'ryan/kept': {
          empty: false,
          truncated: false,
          folders: [{ path: '', notebook: { id: '01JBNOTEBOOK00000000000001', name: 'Work' } }],
        },
      },
    });
    const asWho: DesktopGitHubBrowse = {
      ...browse,
      repos: (account) => {
        calls.push(['repos as', account]);
        return browse.repos();
      },
      folders: (fullName, branch, account) => {
        calls.push(['folders as', account]);
        return browse.folders(fullName, branch);
      },
      // git's own sign-in is the first account's: listed once.
      gitLogin: () => Promise.resolve('ryan'),
    };
    const { add } = await start(asWho);
    Object.assign((window as { penmossDesktop?: object }).penmossDesktop!, {
      githubToken: {
        status: () =>
          Promise.resolve({
            saved: true,
            login: 'ryan',
            problem: null,
            keychain: true,
            signedIn: true,
            accounts: [
              { login: 'ryan', primary: true, signedIn: true, problem: null },
              { login: 'ryan-work', primary: false, signedIn: true, problem: null },
            ],
          }),
        save: () => Promise.resolve(null),
        remove: () => Promise.resolve(null),
        onChange: () => () => undefined,
      },
    });
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    // Never Pick GitHub Account (Ryan, 18 Nov 2026; A1618): the first account's repositories.
    await vi.waitFor(() => expect(screen()).toBe('list'));
    expect(calls).toContainEqual(['repos as', 'ryan']);
    expect($('first-run-account-ryan-work')).toBeNull();
    // The switcher above the list (option 2): every account, the one in use checked.
    await press('first-run-account-switcher');
    await vi.waitFor(() => expect($('first-run-switch-ryan-work')).not.toBeNull());
    expect($('first-run-switch-ryan')?.getAttribute('aria-checked')).toBe('true');
    expect($('first-run-switch-ryan-work')?.getAttribute('aria-checked')).toBe('false');
    expect($('first-run-switch-manage')?.textContent).toBe('Manage GitHub Accounts…');
    // Another account: its repositories, read with its token.
    calls.length = 0;
    await press('first-run-switch-ryan-work');
    await vi.waitFor(() => expect(calls).toContainEqual(['repos as', 'ryan-work']));
    await vi.waitFor(() => expect(screen()).toBe('list'));
    expect(calls).toContainEqual(['folders as', 'ryan-work']);
    // Add Another Account: the sign-in first; back, the work account's repositories again.
    await press('first-run-account-switcher');
    await press('first-run-switch-add');
    await vi.waitFor(() => expect($('first-run-add-account-hint')).not.toBeNull());
    calls.length = 0;
    await press('first-run-back');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    expect(calls).toContainEqual(['repos as', 'ryan-work']);
    await press($$('first-run-notebook-open')[0]!);
    await vi.waitFor(() => expect(add).toHaveBeenCalled());
    expect(add.mock.calls.at(-1)![0]).toMatchObject({
      githubSignIn: true,
      githubAccount: 'ryan-work',
    });
  });

  it('reads repositories as they near the view, a few at a time, and opens those with a notebook', async () => {
    const names = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'];
    const holding = new Set(['ryan/r1', 'ryan/r4', 'ryan/r7', 'ryan/r8']);
    const { browse } = github({
      repos: {
        ok: true,
        via: 'git',
        value: {
          more: false,
          repos: [...names.map((name) => repo(name)), repo('fresh', { empty: true })],
        },
      },
    });
    // Each read waits until the test answers it.
    const pending = new Map<string, () => void>();
    const asked: string[] = [];
    browse.folders = (fullName) => {
      asked.push(fullName);
      return new Promise((resolve) => {
        pending.set(fullName, () =>
          resolve({
            ok: true,
            via: 'git',
            value: {
              empty: false,
              truncated: false,
              folders: holding.has(fullName)
                ? [{ path: '', notebook: { id: `01JB${fullName}`, name: `Notes ${fullName}` } }]
                : [{ path: '', notebook: null }],
            },
          }),
        );
      });
    };
    const answer = async (...fullNames: string[]) => {
      for (const name of fullNames) {
        pending.get(name)!();
        pending.delete(name);
      }
      await settle();
      await settle();
    };
    const row = (name: string) => host.querySelector<HTMLElement>(`[data-repo="ryan/${name}"]`)!;
    const opened = (name: string) =>
      row(name)
        .querySelector('[data-testid="first-run-repo-toggle"]')!
        .getAttribute('aria-expanded');
    // The list shows r0 to r4; r5 is within a list's height below; the rest are further down.
    const index = (each: Element) => names.indexOf((each as HTMLElement).dataset['repo']!.slice(5));
    near = (each) => index(each) >= 0 && index(each) <= 5;

    await start(browse);
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await settle();
    // Three at a time, in the list's order; nothing opens before it is read.
    expect(asked).toEqual(['ryan/r0', 'ryan/r1', 'ryan/r2']);
    expect(names.map(opened)).toEqual(names.map(() => 'false'));
    // r1, opened and closed by hand before its read lands, stays closed.
    await press(row('r1').querySelector<HTMLElement>('[data-testid="first-run-repo-toggle"]')!);
    expect(opened('r1')).toBe('true');
    await press(row('r1').querySelector<HTMLElement>('[data-testid="first-run-repo-toggle"]')!);
    expect(opened('r1')).toBe('false');
    await answer('ryan/r0', 'ryan/r1', 'ryan/r2');
    expect(opened('r1')).toBe('false');
    expect(asked.slice(3)).toEqual(['ryan/r3', 'ryan/r4', 'ryan/r5']);
    // r4 holds a notebook: it opens by itself. r3 and r5 hold none and stay closed.
    await answer('ryan/r3', 'ryan/r4', 'ryan/r5');
    expect([opened('r3'), opened('r4'), opened('r5')]).toEqual(['false', 'true', 'false']);
    expect(row('r4').textContent).toContain('Notes ryan/r4');
    // Nothing further down is read until it nears the view.
    expect(asked).toHaveLength(6);

    // The pointer over the list holds a row in view closed: opening it would move what is under
    // the pointer. It opens when the pointer leaves.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      // Scrolled down to r5: the list shows 100 to 220, r5 to r10.
      const isTree = this.dataset['testid'] === 'first-run-tree';
      const at = isTree ? 100 : this.dataset['repo'] ? index(this) * 20 : 0;
      const height = isTree ? 120 : 20;
      return { top: at, bottom: at + height, left: 0, right: 100, height, width: 100 } as DOMRect;
    });
    const tree = $('first-run-tree')!;
    act(() => {
      tree.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    });
    near = () => true;
    scrolled();
    await settle();
    expect(asked.slice(6)).toEqual(['ryan/r6', 'ryan/r7', 'ryan/r8']);
    await answer('ryan/r6', 'ryan/r7', 'ryan/r8');
    // r7 and r8 hold notebooks, in view.
    expect([opened('r7'), opened('r8')]).toEqual(['false', 'false']);
    act(() => {
      tree.dispatchEvent(
        new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }),
      );
    });
    await settle();
    expect([opened('r7'), opened('r8')]).toEqual(['true', 'true']);
    await answer('ryan/r9');
    expect(opened('r9')).toBe('false');
    // Empty repositories are never read, and stay closed.
    expect(asked).not.toContain('ryan/fresh');
    expect(opened('fresh')).toBe('false');
  });

  it('a repository picked: empty starts at its root, other files ask for a folder', async () => {
    const { browse } = github({
      repos: {
        ok: true,
        via: 'git',
        value: { more: false, repos: [repo('code'), repo('fresh', { empty: true })] },
      },
      folders: {
        'ryan/code': {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            { path: 'docs', notebook: null },
            { path: 'docs/guide', notebook: null },
          ],
        },
        'ryan/fresh': { empty: true, truncated: false, folders: [{ path: '', notebook: null }] },
      },
    });
    await start(browse);
    await press('first-run-start');
    await press('first-run-continue');
    await choose('first-run-way-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    // A new notebook wants an empty repository: those first.
    expect($$('first-run-tree-repo').map((each) => each.dataset['repo'])).toEqual([
      'ryan/fresh',
      'ryan/code',
    ]);
    await press($$('first-run-repo-pick')[0]!);
    expect(screen()).toBe('repo');
    expect(host.querySelector('h2')?.textContent).toBe('Empty Repository');
    expect($('first-run-place')?.textContent).toContain('ryan/fresh');
    await press('first-run-back');
    await press($$('first-run-repo-pick')[1]!);
    expect(host.querySelector('h2')?.textContent).toBe('Pick Folder');
    // A tree (A1703): Root, then the top level, closed; Notebook Goes In names the repository.
    const paths = () => $$('first-run-folder-option').map((each) => each.dataset['path']);
    expect(paths()).toEqual(['', 'docs']);
    expect($$('first-run-folder-option')[0]!.textContent).toContain('Root');
    expect($('first-run-folder-chosen')?.textContent).toBe('Root (ryan/code)');
    await press('first-run-folder-toggle');
    expect(paths()).toEqual(['', 'docs', 'docs/guide']);
    act(() => $$('first-run-folder-option')[1]!.querySelector('input')!.click());
    await settle();
    expect($('first-run-folder-chosen')?.textContent).toBe('docs/');
    await press('first-run-new-folder-open');
    expect($('first-run-new-folder-dialog')?.querySelector('h2')?.textContent).toBe(
      'New Folder in docs/',
    );
    await type('first-run-new-folder', 'a/b');
    await press('first-run-new-folder-add');
    expect($('first-run-new-folder-problem')?.textContent).toContain('no slashes');
    await type('first-run-new-folder', 'notes');
    await press('first-run-new-folder-add');
    expect($('first-run-new-folder-dialog')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('[data-path="docs/notes"] input')?.checked).toBe(
      true,
    );
    await press('first-run-continue');
    expect(screen()).toBe('name');
    expect($('first-run-name-input')).toHaveProperty('value', 'Notes');
    expect($('first-run-place')?.textContent).toContain('docs/notes/');
  });

  it('a repository holding one notebook offers to open it, never a second one silently', async () => {
    const { browse } = github({
      repos: { ok: true, via: 'git', value: { more: false, repos: [repo('kept')] } },
      folders: {
        'ryan/kept': {
          empty: false,
          truncated: false,
          folders: [{ path: '', notebook: { id: '01JBNOTEBOOK00000000000001', name: 'Personal' } }],
        },
      },
    });
    await start(browse);
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await press($$('first-run-repo-pick')[0]!);
    expect(host.querySelector('h2')?.textContent).toBe('Personal Is Already Here');
    expect($('first-run-open')?.textContent).toBe('Open Personal');
    // At the root, so there is no folder beside it for another.
    expect($('first-run-another')).toBeNull();
  });

  it('Pick Folder is a tree with a filter that keeps parents, and marks the notebooks (A1703)', async () => {
    const { browse } = github({
      repos: { ok: true, via: 'git', value: { more: false, repos: [repo('mixed')] } },
      folders: {
        'ryan/mixed': {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            { path: 'src', notebook: null },
            { path: 'src/lib', notebook: null },
            { path: 'src/lib/guide', notebook: null },
            { path: 'docs', notebook: null },
            { path: 'docs/team', notebook: { id: '01JBNOTEBOOK00000000000088', name: 'Team' } },
          ],
        },
      },
    });
    const { add } = await start(browse);
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await press($$('first-run-repo-pick')[0]!);
    await vi.waitFor(() =>
      expect(host.querySelector('h2')?.textContent).toBe('Team Is Already Here'),
    );
    await press('first-run-start-another');
    expect(screen()).toBe('folder');
    const rows = () =>
      [
        ...host.querySelectorAll<HTMLElement>('[data-testid="first-run-folder-tree"] [data-path]'),
      ].map((each) => each.dataset['path']);
    // The levels down to the notebook start open; the notebook shows, with Open.
    expect(rows()).toEqual(['', 'docs', 'docs/team', 'src']);
    expect($('first-run-folder-notebook-chip')?.textContent).toBe('Notebook: Team');
    expect($('first-run-folder-open')).not.toBeNull();
    // A count while closed.
    expect(host.querySelector('[data-path="src"]')?.textContent).toContain('1');
    // Filter Folders keeps each match's parents, every level open, and marks the match.
    await type('first-run-folder-filter', 'GUI');
    expect(rows()).toEqual(['src', 'src/lib', 'src/lib/guide']);
    expect(host.querySelector('[data-path="src/lib/guide"] mark')?.textContent).toBe('gui');
    expect($('first-run-folder-all')).toHaveProperty('disabled', true);
    await type('first-run-folder-filter', 'zzz');
    expect($('first-run-folder-none')?.textContent).toContain('No Folder Matches “zzz”');
    await press('first-run-folder-clear');
    expect(rows()).toEqual(['', 'docs', 'docs/team', 'src']);
    // Notebooks (1) shows only those.
    expect($('first-run-folder-notebooks')?.textContent).toBe('Notebooks (1)');
    await press('first-run-folder-notebooks');
    expect(rows()).toEqual(['docs', 'docs/team']);
    await press('first-run-folder-notebooks');
    // Collapse All, then Expand All.
    expect($('first-run-folder-all')?.getAttribute('aria-label')).toBe('Collapse All');
    await press('first-run-folder-all');
    expect(rows()).toEqual(['', 'docs', 'src']);
    expect($('first-run-folder-all')?.getAttribute('aria-label')).toBe('Expand All');
    await press('first-run-folder-all');
    expect(rows()).toEqual(['', 'docs', 'docs/team', 'src', 'src/lib', 'src/lib/guide']);
    // Open opens the notebook the folder holds.
    await press('first-run-folder-open');
    await vi.waitFor(() =>
      expect(add).toHaveBeenLastCalledWith(
        expect.objectContaining({ remote: 'https://github.com/ryan/mixed.git', dir: 'docs/team' }),
      ),
    );
  });

  it('asks Pick Branch for a repository of several branches, with a filter past eight (A1621)', async () => {
    const many = ['main', ...Array.from({ length: 9 }, (_, i) => `feature-${i + 1}`), 'dev'];
    const { browse, calls } = github({
      repos: { ok: true, via: 'git', value: { more: false, repos: [repo('scratch')] } },
      branches: { 'ryan/scratch': many },
      folders: {
        'ryan/scratch@dev': {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            { path: 'penmoss', notebook: { id: '01JBNOTEBOOK00000000000077', name: 'Quanta' } },
          ],
        },
      },
    });
    await start(browse);
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await press($$('first-run-repo-pick')[0]!);
    await vi.waitFor(() => expect(screen()).toBe('branch'));
    expect(host.querySelector('h2')?.textContent).toBe('Pick Branch');
    expect($$('first-run-pick-branch')).toHaveLength(11);
    await type('first-run-branch-filter', 'DE');
    expect(
      $$('first-run-pick-branch').map((each) => each.querySelector('strong')?.textContent),
    ).toEqual(['dev']);
    act(() => $$('first-run-pick-branch')[0]!.querySelector('input')!.click());
    await settle();
    await press('first-run-continue');
    await vi.waitFor(() =>
      expect(host.querySelector('h2')?.textContent).toBe('Quanta Is Already Here'),
    );
    expect(calls).toContainEqual(['folders', 'ryan/scratch', 'dev']);
    // Back from the repository goes to Pick Branch, not past it.
    await press('first-run-back');
    expect(screen()).toBe('branch');
  });

  it('goes straight to the folders of a repository with one branch, and offers the default when branches can’t be read', async () => {
    const { browse, calls } = github({
      repos: { ok: true, via: 'git', value: { more: false, repos: [repo('kept')] } },
    });
    await start(browse);
    await press('first-run-start');
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await press($$('first-run-repo-pick')[0]!);
    await vi.waitFor(() => expect(screen()).toBe('folder'));
    expect(calls).toContainEqual(['branches', 'ryan/kept', 'main']);
    // One branch: Back goes to the list, since Pick Branch was never shown.
    await press('first-run-back');
    expect(screen()).toBe('list');

    browse.branches = () =>
      Promise.resolve({ ok: false, error: { reason: 'offline', message: 'Can’t reach GitHub.' } });
    await press($$('first-run-repo-pick')[0]!);
    await vi.waitFor(() => expect($('first-run-branch-problem')).not.toBeNull());
    expect($('first-run-branch-problem')?.textContent).toContain('Can’t reach GitHub.');
    expect($('first-run-branch-default')?.textContent).toBe('Use main');
    await press('first-run-branch-default');
    await vi.waitFor(() => expect(screen()).toBe('folder'));
  });

  it('with no GitHub sign-in in git, offers Paste a URL Instead', async () => {
    const { browse } = github({
      repos: { ok: false, error: { reason: 'no_credential', message: 'none' } },
    });
    await start(browse);
    await press('first-run-start');
    await press('first-run-continue');
    await press('first-run-continue');
    await vi.waitFor(() => expect($('first-run-github')?.dataset['state']).toBe('signed-out'));
    expect(host.querySelector('h2')?.textContent).toBe('Sign In to GitHub');
    expect($('first-run-gh-hint')?.textContent).toContain('gh auth login');
    await press('first-run-url-instead');
    expect(screen()).toBe('url');
    // Back goes to Pick Repository, not to the sign-in.
    await press('first-run-back');
    expect(screen()).toBe('way');
  });

  it('stays on Setting Up until the first sync, and a failed one offers Retry and Open Anyway', async () => {
    const sync = feed();
    const syncNow = vi.fn();
    const made = macGit();
    Object.assign(window, {
      penmossDesktop: {
        git: made.git,
        gitManage: made.gitManage,
        github: made.github,
      } as unknown as PenmossDesktop,
    });
    const sources = new Sources({ git: made.git, makeGit: fakeSource(sync, syncNow) });
    await sources.load();
    render(sources);
    await press('first-run-start');
    await press('first-run-continue');
    await choose('first-run-way-url');
    await press('first-run-continue');
    await type('first-run-url-input', 'git@github.com:me/notes.git');
    await press('first-run-continue');
    await press('first-run-make');
    await vi.waitFor(() => expect($('first-run-setup')?.dataset['state']).toBe('syncing'));
    expect(host.querySelector('h2')?.textContent).toBe('Making Notes');
    expect($$('first-run-step').map((each) => each.textContent)).toEqual([
      'Set up the notebook',
      'First sync…',
    ]);
    // The list has the notebook, but the first run stays until it syncs.
    expect($('the-app')).toBeNull();
    act(() => sync.set('offline', 'Could not reach the git host.'));
    expect(host.querySelector('h2')?.textContent).toBe('Couldn’t Finish Setting Up');
    expect($$('first-run-step')[1]!.textContent).toBe(
      'First sync failed: Could not reach the git host.',
    );
    expect(host.textContent).toContain('Nothing is lost.');
    await press('first-run-retry');
    expect(syncNow).toHaveBeenCalled();
    expect($('first-run-setup')?.dataset['state']).toBe('syncing');
    act(() => sync.set('synced'));
    await vi.waitFor(() => expect($('the-app')?.textContent).toBe('NB1'));
  });

  it('says to open the Mac app where there is no git', () => {
    render(new Sources({ git: null }));
    expect($('first-run-no-mac')).not.toBeNull();
    expect($('the-app')).toBeNull();
  });

  it('in the capture window, says where to add one instead', async () => {
    const { git } = macGit();
    const sources = new Sources({ git, makeGit: fakeSource() });
    await sources.load();
    const done = vi.fn();
    Object.assign(window, {
      penmossDesktop: { git, capture: { done } } as unknown as PenmossDesktop,
    });
    render(sources, true);
    expect($('first-run-capture')).not.toBeNull();
    expect($('first-run')).toBeNull();
    // Escape closes the window, as it does with a notebook.
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(done).toHaveBeenCalledWith(false);
  });

  it('opens the app at once when there is a notebook, its root the Journal notebook', async () => {
    const { git, add } = macGit();
    await add({ remote: 'x', dir: '', name: 'Work' });
    const sources = new Sources({ git, makeGit: fakeSource() });
    await sources.load();
    render(sources);
    expect($('the-app')?.textContent).toBe('NB1');
    expect($('first-run')).toBeNull();
  });
});

describe('Add Notebook from Settings: the same screens (A1562)', () => {
  /** The Mac's git with one notebook on it already (NB1, "Work"), and Add Notebook open. */
  async function openAdd(browse?: DesktopGitHubBrowse) {
    const made = macGit(browse);
    await made.add({ remote: 'x', dir: '', name: 'Work' });
    made.add.mockClear();
    Object.assign(window, {
      penmossDesktop: {
        git: made.git,
        gitManage: made.gitManage,
        github: made.github,
      } as unknown as PenmossDesktop,
    });
    const sources = new Sources({ git: made.git, makeGit: fakeSource() });
    await sources.load();
    const onClose = vi.fn();
    act(() =>
      root.render(
        <SourcesProvider sources={sources}>
          <AddNotebook
            git={made.git}
            gitManage={made.gitManage}
            github={made.github}
            onClose={onClose}
          />
        </SourcesProvider>,
      ),
    );
    await settle();
    return { ...made, onClose };
  }

  it('starts at Create or Open Notebook, with Cancel in place of Back; Cancel and Escape close it', async () => {
    const { onClose } = await openAdd();
    expect($('add-notebook')).not.toBeNull();
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Add Notebook');
    // No welcome: the first screen is the first run's step 1, its words for a later notebook.
    expect(screen()).toBe('goal');
    expect(host.textContent).toContain('Step 1 of 3');
    expect(host.querySelector('h2')?.textContent).toBe('Create or Open Notebook');
    expect($('first-run-new')?.textContent).toContain('A new, empty notebook');
    expect(host.textContent).not.toContain('Your first Penmoss notebook');
    expect($('first-run-back')).toBeNull();
    await press('first-run-cancel');
    expect(onClose).toHaveBeenCalledTimes(1);
    // Past the first screen it is Back, as on the first run.
    await press('first-run-continue');
    expect(screen()).toBe('way');
    expect($('first-run-cancel')).toBeNull();
    await press('first-run-back');
    expect(screen()).toBe('goal');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('ends on the new notebook’s page in Settings, with no sample notes', async () => {
    const { add, onClose } = await openAdd();
    window.history.replaceState(null, '', '/settings/git-notebooks');
    await press('first-run-continue');
    await choose('first-run-way-url');
    await press('first-run-continue');
    await type('first-run-url-input', 'git@github.com:me/field-notes.git');
    await press('first-run-continue');
    expect(screen()).toBe('name');
    await press('first-run-make');
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({ remote: 'git@github.com:me/field-notes.git', name: 'Field Notes' }),
    );
    expect(window.location.pathname).toBe('/settings/git-notebooks/NB1');
    expect(addSampleNotes).not.toHaveBeenCalled();
  });

  it('marks the notebooks on this Mac Already Added, in the list and in a picked repository', async () => {
    const { browse } = github({
      repos: {
        ok: true,
        via: 'git',
        value: { more: false, repos: [repo('kept'), repo('solo')] },
      },
      folders: {
        'ryan/kept': {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            { path: 'work', notebook: { id: 'NB1', name: 'Work' } },
            { path: 'home', notebook: { id: '01JBNOTEBOOK00000000000002', name: 'Home' } },
          ],
        },
        'ryan/solo': {
          empty: false,
          truncated: false,
          folders: [{ path: '', notebook: { id: 'NB1', name: 'Work' } }],
        },
      },
    });
    const { add } = await openAdd(browse);
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await settle();
    const notebook = (dir: string) =>
      host.querySelector<HTMLElement>(`[data-testid="first-run-notebook"][data-dir="${dir}"]`)!;
    expect(notebook('work').getAttribute('aria-disabled')).toBe('true');
    expect(notebook('work').textContent).toContain('Already Added');
    expect(notebook('work').querySelector('[data-testid="first-run-notebook-open"]')).toBeNull();
    // Home is not on this Mac: it opens.
    expect(
      notebook('home').querySelector('[data-testid="first-run-notebook-open"]'),
    ).not.toBeNull();
    // A picked repository holding several: the one on this Mac can't be picked.
    await press($$('first-run-repo-pick')[0]!);
    expect(screen()).toBe('repo');
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((each) => each.disabled)).toEqual([true, false]);
    expect(radios[1]!.checked).toBe(true);
    expect($('first-run-open')).toHaveProperty('disabled', false);
    await press('first-run-back');
    // A picked repository holding only that one: it says so, with no Open.
    await press($$('first-run-repo-pick')[1]!);
    expect($('first-run-already-added')?.textContent).toContain('Already Added');
    expect($('first-run-open')).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });

  it('goes straight to the tree when a repository’s one notebook is already here (A1623)', async () => {
    const { browse } = github({
      repos: { ok: true, via: 'git', value: { more: false, repos: [repo('kept')] } },
      folders: {
        'ryan/kept': {
          empty: false,
          truncated: false,
          folders: [
            { path: '', notebook: null },
            { path: 'work', notebook: { id: 'NB1', name: 'Work' } },
          ],
        },
      },
    });
    await openAdd(browse);
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    await press($$('first-run-repo-pick')[0]!);
    expect(screen()).toBe('folder');
    expect(host.textContent).toContain(
      'Work is already on this Mac. Pick a folder for a new notebook.',
    );
    expect($('first-run-folder-notebook-chip')?.textContent).toBe('Notebook: Work · Already Added');
    expect($('first-run-folder-open')).toBeNull();
    // No typed folder name anywhere (A1623).
    expect($('first-run-another')).toBeNull();
  });

  it('says when it can’t reach GitHub, with Try Again and Paste a URL Instead', async () => {
    const { browse, calls } = github({
      repos: { ok: true, via: 'git', value: { more: false, repos: [repo('notes')] } },
    });
    const reachable = browse.repos.bind(browse);
    let offline = true;
    browse.repos = () =>
      offline
        ? Promise.resolve({
            ok: false,
            error: { reason: 'offline', message: 'Can’t reach github.com.' },
          })
        : reachable();
    await openAdd(browse);
    await choose('first-run-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect($('first-run-github')?.dataset['state']).toBe('unreachable'));
    expect(host.querySelector('h2')?.textContent).toBe('Can’t Reach GitHub');
    expect($('first-run-github-problem')?.textContent).toBe(
      'Check the connection, then try again.',
    );
    expect($('first-run-url-instead')).not.toBeNull();
    // Back on line, Try Again lists the repositories.
    offline = false;
    await press('first-run-retry');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    expect($$('first-run-tree-repo').map((each) => each.dataset['repo'])).toEqual(['ryan/notes']);
    expect(calls).toContainEqual(['repos']);
  });

  it('says when GitHub cut the folder list short, and only then', async () => {
    const folders = (truncated: boolean) => ({
      empty: false,
      truncated,
      folders: [
        { path: '', notebook: null },
        { path: 'docs', notebook: null },
      ],
    });
    const { browse } = github({
      repos: {
        ok: true,
        via: 'git',
        value: { more: false, repos: [repo('big'), repo('small')] },
      },
      folders: { 'ryan/big': folders(true), 'ryan/small': folders(false) },
    });
    await openAdd(browse);
    await press('first-run-continue');
    await choose('first-run-way-existing');
    await press('first-run-continue');
    await vi.waitFor(() => expect(screen()).toBe('list'));
    const pick = (fullName: string) =>
      host.querySelector<HTMLElement>(
        `[data-repo="${fullName}"] [data-testid="first-run-repo-pick"]`,
      )!;
    // A repository too big for GitHub's whole tree: Pick Folder says some aren't shown.
    await press(pick('ryan/big'));
    expect(host.querySelector('h2')?.textContent).toBe('Pick Folder');
    expect(host.textContent).toContain(
      'GitHub left some folders out of a large repository. Paste a URL with the folder for one not listed.',
    );
    await press('first-run-back');
    await press(pick('ryan/small'));
    expect(host.querySelector('h2')?.textContent).toBe('Pick Folder');
    expect(host.textContent).not.toContain('GitHub left some folders out');
  });
});

describe('the words the first run takes from a repository', () => {
  it('names a notebook after its repository', () => {
    expect(nameFromRepo('field-notes')).toBe('Field Notes');
    expect(nameFromRepo('work_log.git')).toBe('Work Log');
    expect(repoNameOf('git@github.com:me/field-notes.git')).toBe('field-notes');
    expect(repoNameOf('https://example.com/a/b/notes/')).toBe('notes');
  });
});
