// @vitest-environment happy-dom
/**
 * The relay's Add Notebook (A1701): the app's own `AddNotebook`, unchanged, over the relay's
 * bridge (src/relay/bridge.ts), with the relay's words. Opening a notebook goes through the app's
 * steps (Create or Open Notebook, Pick Repository with no sign-in asked, since the relay's App
 * answers, then Setting Up until the relay's first sync), and starting one names it first.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  relayDesktop,
  relaySource,
  type RelayCall,
  type RelayNotebook,
} from '../../src/relay/bridge';
import { SourcesProvider } from '../../src/sources/context';
import { AddNotebook } from '../../src/first-run/FirstRun';
import { MAC_WORDS, RELAY_WORDS, setHostWords } from '../../src/sources/host-words';
import { Sources } from '../../src/sources/registry';

const repo = (fullName: string, extra: Record<string, unknown> = {}) => ({
  fullName,
  owner: fullName.split('/')[0]!,
  name: fullName.split('/')[1]!,
  visibility: 'private',
  defaultBranch: 'main',
  cloneUrl: `https://github.com/${fullName}.git`,
  pushedAt: '2026-11-06T10:00:00Z',
  canPush: true,
  empty: false,
  ...extra,
});

/** The relay, as its bridge answers: the App's two repositories, one holding a notebook. */
function relay() {
  const calls: unknown[][] = [];
  const served: RelayNotebook[] = [];
  const answer: RelayCall = <T,>(name: string, args: readonly unknown[]) => {
    calls.push([name, ...args]);
    const value = ((): unknown => {
      switch (name) {
        case 'list':
          return served;
        case 'gitLogin':
          return 'htxryan';
        case 'status':
          return {
            accounts: [],
            saved: false,
            login: null,
            problem: null,
            keychain: true,
            signedIn: false,
          };
        case 'repos':
          return {
            ok: true,
            via: 'git',
            value: {
              more: false,
              repos: [
                repo('ryan/notes'),
                repo('ryan/empty', { empty: true }),
                // Quanta's shape: the notebook is on `dev`, the default `main` has none.
                repo('acme/scratch', { pushedAt: '2026-11-01T10:00:00Z' }),
              ],
            },
          };
        case 'branches':
          return {
            ok: true,
            via: 'git',
            value: args[0] === 'acme/scratch' ? ['main', 'Archive', 'dev'] : [args[1]],
          };
        case 'owners':
          return { ok: true, via: 'git', value: [{ login: 'htxryan', kind: 'user' }] };
        case 'folders':
          return {
            ok: true,
            via: 'git',
            value:
              args[0] === 'acme/scratch'
                ? {
                    empty: false,
                    truncated: false,
                    folders: [
                      { path: '', notebook: null },
                      { path: 'claude-global', notebook: null },
                      ...(args[1] === 'dev'
                        ? [{ path: 'penmoss', notebook: { id: 'NB-Q', name: 'Quanta' } }]
                        : []),
                    ],
                  }
                : args[0] === 'ryan/notes'
                  ? {
                      empty: false,
                      truncated: false,
                      folders: [{ path: '', notebook: { id: 'NB-P', name: 'Personal' } }],
                    }
                  : { empty: true, truncated: false, folders: [{ path: '', notebook: null }] },
          };
        case 'add': {
          const input = args[0] as { remote: string; name?: string; dir: string; branch: string };
          const notebookId = input.remote.includes('notes')
            ? 'NB-P'
            : input.remote.includes('scratch')
              ? 'NB-Q'
              : 'NB-NEW';
          if (notebookId === 'NB-NEW' && !input.name)
            return { ok: true, value: { kind: 'needs-name' } };
          const notebook: RelayNotebook = {
            notebookId,
            name: input.name ?? 'Personal',
            remote: input.remote,
            repository: 'github.com/x',
            branch: input.branch,
            dir: input.dir,
            hasToken: false,
            syncedAt: Date.now(),
            problem: null,
          };
          served.push(notebook);
          return { ok: true, value: { kind: 'added', created: Boolean(input.name), notebook } };
        }
        default:
          return null;
      }
    })();
    return Promise.resolve(value as T);
  };
  return { answer, calls };
}

/** Every row of the tree in view (happy-dom's IntersectionObserver never answers). */
class SeeingObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    queueMicrotask(() =>
      this.callback(
        [{ target, isIntersecting: true }] as unknown as IntersectionObserverEntry[],
        this as never,
      ),
    );
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', SeeingObserver);
  setHostWords(RELAY_WORDS);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setHostWords(MAC_WORDS);
  Reflect.deleteProperty(window, 'penmossDesktop');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const $ = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const $$ = (testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const screen = () => host.querySelector('[data-screen]')?.getAttribute('data-screen');
const title = () => host.querySelector('h2')?.textContent;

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

async function choose(testId: string) {
  const input = $(testId)?.querySelector('input');
  if (!input) throw new Error(`no ${testId}`);
  act(() => input.click());
  await settle();
}

async function type(testId: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  if (!input) throw new Error(`no ${testId}`);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
}

async function open() {
  const made = relay();
  const bridge = relayDesktop(made.answer);
  Object.assign(window, { penmossDesktop: bridge.desktop });
  const sources = new Sources({ git: bridge.git, makeGit: relaySource(bridge.notebooks) });
  await sources.load();
  const added = vi.fn();
  const closed = vi.fn();
  act(() =>
    root.render(
      <SourcesProvider sources={sources}>
        <AddNotebook git={bridge.git} onClose={closed} onAdded={added} />
      </SourcesProvider>,
    ),
  );
  await settle();
  return { ...made, added, closed };
}

describe('the relay’s Add Notebook (A1701)', () => {
  it('is the app’s Add Notebook: open a notebook through the App, then the first sync', async () => {
    const { calls, added } = await open();
    expect(screen()).toBe('goal');
    expect(title()).toBe('Create or Open Notebook');
    await choose('first-run-existing');
    await press('first-run-continue');
    await settle();
    // The relay's App answers as a Mac's git sign-in would: no sign-in screen.
    expect(screen()).toBe('list');
    expect($('first-run-via')?.textContent).toBe('htxryan');
    await settle();
    await settle();
    const notebooks = $$('first-run-notebook');
    expect(notebooks.map((each) => each.querySelector('strong')?.textContent)).toEqual([
      'Personal',
    ]);
    await press(
      notebooks[0]!.querySelector<HTMLElement>('[data-testid="first-run-notebook-open"]')!,
    );
    await settle();
    expect(calls).toContainEqual([
      'add',
      { remote: 'https://github.com/ryan/notes.git', branch: 'main', dir: '' },
    ]);
    expect(added).toHaveBeenCalledWith('NB-P');
  });

  it('starts a new notebook in an empty repository, named on the app’s Name Your Notebook', async () => {
    const { calls, added } = await open();
    await press('first-run-continue');
    expect(screen()).toBe('way');
    expect($('first-run-way-url')?.textContent).toContain(
      'Any GitHub repository this relay can reach',
    );
    await choose('first-run-way-existing');
    await press('first-run-continue');
    await settle();
    expect(screen()).toBe('list');
    await press($$('first-run-repo-pick')[0]!);
    expect(screen()).toBe('repo');
    expect(title()).toBe('Empty Repository');
    await press('first-run-continue');
    expect(screen()).toBe('name');
    await type('first-run-name-input', 'Scratch');
    await press('first-run-make');
    await settle();
    expect(calls).toContainEqual([
      'add',
      { remote: 'https://github.com/ryan/empty.git', branch: 'main', dir: '', name: 'Scratch' },
    ]);
    expect(added).toHaveBeenCalledWith('NB-NEW');
  });

  it('finds a notebook on another branch through Pick Branch, as Android does (A1621)', async () => {
    const { calls, added } = await open();
    await press('first-run-continue');
    await choose('first-run-way-existing');
    await press('first-run-continue');
    await settle();
    const scratch = $$('first-run-repo-pick').find(
      (each) => each.closest('[data-repo]')?.getAttribute('data-repo') === 'acme/scratch',
    );
    await press(scratch!);
    expect(screen()).toBe('branch');
    expect(title()).toBe('Pick Branch');
    const branches = $$('first-run-pick-branch');
    expect(branches.map((each) => each.querySelector('strong')?.textContent)).toEqual([
      'main',
      'Archive',
      'dev',
    ]);
    expect(branches[0]!.textContent).toContain('Default');
    act(() => branches[2]!.querySelector('input')!.click());
    await settle();
    await press('first-run-continue');
    await settle();
    expect(screen()).toBe('repo');
    expect(title()).toBe('Quanta Is Already Here');
    expect($('first-run-place')?.textContent).toContain('dev');
    await press('first-run-open');
    await settle();
    expect(calls).toContainEqual(['folders', 'acme/scratch', 'dev']);
    expect(calls).toContainEqual([
      'add',
      { remote: 'https://github.com/acme/scratch.git', branch: 'dev', dir: 'penmoss' },
    ]);
    expect(added).toHaveBeenCalledWith('NB-Q');
  });

  it('shows the app’s Pick Folder tree, with its filter and Start Another (A1703)', async () => {
    await open();
    await press('first-run-continue');
    await choose('first-run-way-existing');
    await press('first-run-continue');
    await settle();
    const scratch = $$('first-run-repo-pick').find(
      (each) => each.closest('[data-repo]')?.getAttribute('data-repo') === 'acme/scratch',
    );
    await press(scratch!);
    act(() => $$('first-run-pick-branch')[2]!.querySelector('input')!.click());
    await settle();
    await press('first-run-continue');
    await settle();
    expect(title()).toBe('Quanta Is Already Here');
    // Start Another opens the folders, never a typed name (A1623).
    expect($('first-run-another')).toBeNull();
    await press('first-run-start-another');
    expect(screen()).toBe('folder');
    expect($('first-run-folder-tree')).not.toBeNull();
    expect($('first-run-folder-filter')).not.toBeNull();
    expect($('first-run-folder-notebook-chip')?.textContent).toBe('Notebook: Quanta');
    expect($('first-run-folder-notebooks')?.textContent).toBe('Notebooks (1)');
    await type('first-run-folder-filter', 'claude');
    const shown = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-testid="first-run-folder-tree"] [data-path]',
      ),
    ].map((each) => each.dataset['path']);
    expect(shown).toEqual(['claude-global']);
  });

  it('takes a token for another account on the app’s GitHub Accounts, in the relay’s words', async () => {
    const { calls } = await open();
    await choose('first-run-existing');
    await press('first-run-continue');
    await settle();
    await press('first-run-account-switcher');
    await press('first-run-switch-manage');
    expect(screen()).toBe('accounts');
    expect(title()).toBe('GitHub Accounts');
    expect($('github-token-input')).not.toBeNull();
    expect($('github-token')?.textContent).toContain(
      'A fine-grained token with Contents (read and write) on your notebooks’ repositories',
    );
    expect($('github-token')?.textContent).not.toContain('penmoss with Issues');
    expect(calls).toContainEqual(['status']);
  });

  it('cancels back to the Notebooks page', async () => {
    const { closed } = await open();
    await press('first-run-cancel');
    expect(closed).toHaveBeenCalled();
  });
});
