/**
 * Git notebooks in the Mac app's main process (T50 G3 and G5: #151, #153; A824, A853–A857).
 *
 * The page runs each notebook's engine (`@penmoss/git-notebook`) and keeps its docs in IndexedDB;
 * main runs git for it (the `penmoss:git:*` channels), so the page never reaches a git host and
 * never holds a credential. Per notebook main keeps:
 *
 * - its entry in `git-notebooks.json` (remote, branch, directory, cadence, signing);
 * - a bare partial clone in `git-notebooks/<localId>/repo.git` (A837), which is disposable;
 * - a personal access token and the writer's secret (A821) in `git-secrets.json`, each encrypted
 *   with `safeStorage` (the Keychain's "Penmoss Safe Storage" key). The token goes to git through
 *   `GIT_ASKPASS` (NodeGitTransport) and never back to the page.
 *
 * A notebook syncs with whatever repository it names, and git follows its own configuration:
 * Penmoss asks GitHub nothing about privacy (D61) and refuses no rewrite (D62).
 *
 * Removing a notebook and Delete for good ask the Mac's owner first too (D34), as admin changes do.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ulid } from '@penmoss/core/ids';
import { isTransportOp, runTransportOp, type TransportOp } from '@penmoss/git-notebook';
import {
  GitTransportError,
  gitRunner,
  NodeGitTransport,
  redactRemote,
  remoteParts,
} from '@penmoss/git-notebook/system-git';
import {
  isNoReplyEmail,
  isPrivateEmailRefusal,
  isTokenText,
  isTokenUser,
  noReplyEmail,
  noReplyIdentity,
  validCommitEmail,
  validCommitName,
  type GitHubAccount,
} from '@penmoss/git-notebook/identity';
import { cleanNotebookName, NOTEBOOK_NAME_MAX } from '@penmoss/git-notebook/layout';
import { commitPurges } from '@penmoss/git-notebook/purge-check';
import { PurgeGuard, Refused } from './git-notebook-guards';
import {
  GitNotebookStore,
  LOCAL_ID,
  NOTEBOOK_ID,
  CADENCE,
  type GitNotebookEntry,
} from './git-notebook-store';
import { fitWords, repositoryName, repositoryWords } from './owner-words';
import { refuse, type GitAnswer, type GitRefusal, type OwnerCheck } from './git-answers';
import { GitNotebookConfirms, type PendingPurge } from './git-notebook-confirms';

// What other modules and the tests take from here, wherever it is kept.
export { withCadence, type GitNotebookEntry } from './git-notebook-store';
export { checkWords, fitWords, noteWords, repositoryName } from './owner-words';
export type { GitAnswer, GitRefusal, OwnerCheck } from './git-answers';

/** What the page is told about a notebook: never its token. */
export interface GitNotebookView {
  readonly localId: string;
  readonly notebookId: string;
  readonly salt?: string;
  readonly name: string;
  /** Renamed here and not yet in `notebook.json` (Ryan's review of PR #192); null: none. */
  readonly pendingName: string | null;
  readonly create: boolean;
  /** Credentials in a remote are refused at add, so this is the remote as given. */
  readonly remote: string;
  /** `github.com/owner/repo`, or the host and path: how Status names the repository. */
  readonly repository: string;
  /** The host as the remote names it (an SSH alias stays the alias); 'this Mac' for a path. */
  readonly host: string;
  /**
   * The host's real name, where its pages are on the web (A1565): an SSH alias resolved to the
   * `HostName` SSH uses for it, else `host`; '' for a repository on this Mac.
   */
  readonly webHost: string;
  readonly branch: string;
  readonly dir: string;
  readonly pushDelayS: number;
  readonly pullEveryMin: number;
  readonly sign: boolean;
  /** This notebook's own commit identity (#170 F6), or null for git's. */
  readonly author: { readonly name: string; readonly email: string } | null;
  /**
   * Who it commits as without its own identity (PEN-399): its GitHub account's no-reply address
   * once Penmoss knows the account; null for git's own.
   */
  readonly github: { readonly name: string; readonly email: string } | null;
  readonly hasToken: boolean;
  /** The GitHub account whose token it keeps: the one it was added with (PEN-311 item 6). */
  readonly account?: string | null;
  readonly filterIgnored: boolean;
}

export interface GitNotebooksOptions {
  /** The app's data directory. */
  readonly dir: string;
  /** Encrypts with the Keychain's key; null when it cannot (then nothing is kept on disk). */
  readonly seal: (plain: string) => Promise<string | null>;
  readonly unseal: (sealed: string) => Promise<string | null>;
  readonly ownerCheck: OwnerCheck;
  readonly platform: NodeJS.Platform;
  /** Extra environment for git (the suite isolates git's config with it). */
  readonly gitEnv?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
  readonly log?: (message: string) => void;
  /** Told when the list changes, so every window reads it again. */
  readonly onChange?: () => void;
  /**
   * An SSH remote's host as SSH resolves it (`ssh -G`, ssh-host.ts): `github-quanta`, a `Host`
   * in `~/.ssh/config`, is `github.com` (A1565). Absent: the host as the remote says it.
   */
  readonly resolveSshHost?: (host: string) => Promise<string>;
  /**
   * The GitHub account a notebook on github.com pushes as (PEN-399): `GET /user` with its own
   * token, else its account's sign-in, else git's credential. Null when none says.
   */
  readonly githubAccount?: (
    entry: GitNotebookEntry,
    token: string | null,
  ) => Promise<GitHubAccount | null>;
}

/** How long a GitHub account that could not be learned waits before it is asked again. */
const ACCOUNT_RETRY_MS = 10 * 60_000;

/** How long a notebook may be named (the sidebar shows it). */
const MAX_NAME = NOTEBOOK_NAME_MAX;

/** A notebook directory as stored: no slashes at the ends, no `.` or `..`, or null if invalid. */
export function cleanDir(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
  if (trimmed === '') return '';
  const parts = trimmed.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..' || part === '.git')) {
    return null;
  }
  if (trimmed.length > 200 || /[\p{Cc}\\]/u.test(trimmed)) return null;
  return trimmed;
}

export class GitNotebooks {
  private readonly store: GitNotebookStore;
  private readonly transports = new Map<string, NodeGitTransport>();
  /** The confirmations of Delete for good as commits use them (git-notebook-guards.ts). */
  private readonly guard: PurgeGuard;
  private readonly now: () => number;
  /** SSH hosts as SSH resolves them (A1565), learnt before a view names them. */
  private readonly webHosts = new Map<string, string>();
  private readonly confirms: GitNotebookConfirms;

  constructor(private readonly options: GitNotebooksOptions) {
    this.store = new GitNotebookStore({
      dir: options.dir,
      seal: options.seal,
      unseal: options.unseal,
      ...(options.onChange ? { onChange: options.onChange } : {}),
    });
    this.now = options.now ?? Date.now;
    this.guard = new PurgeGuard(this.now);
    this.confirms = new GitNotebookConfirms({
      store: this.store,
      guard: this.guard,
      transportFor: (entry) => this.transportFor(entry),
      ownerCheck: options.ownerCheck,
      now: this.now,
    });
  }

  /** Clones live here (A837): `git-notebooks/<localId>/repo.git`. */
  cloneDir(localId: string): string {
    return join(this.options.dir, 'git-notebooks', localId);
  }

  /**
   * What an agent's clone of this notebook needs (T54, A993): its target, token, signing and
   * commit identity. For main alone, never the page: the token is in it.
   */
  async forAgent(localId: unknown): Promise<{
    readonly entry: GitNotebookEntry;
    readonly token: string | null;
  } | null> {
    const entry = await this.store.entry(localId);
    if (!entry) return null;
    return { entry: withDefaultAuthor(entry), token: await this.store.token(entry) };
  }

  /** Every notebook with its token, for main only: the agents' clones made for each (D52). */
  async forAgents(): Promise<
    { readonly entry: GitNotebookEntry; readonly token: string | null }[]
  > {
    const registry = await this.store.registry();
    return Promise.all(
      registry.notebooks.map(async (entry) => ({
        entry: withDefaultAuthor(entry),
        token: await this.store.token(entry),
      })),
    );
  }

  // --- the list ---

  async list(): Promise<GitNotebookView[]> {
    const registry = await this.store.registry();
    const secrets = await this.store.secrets();
    await this.learnHosts(registry.notebooks);
    return registry.notebooks.map((entry) => this.view(entry, `token:${entry.localId}` in secrets));
  }

  /** Resolves the SSH hosts of these notebooks' remotes, for `view`'s `webHost` (A1565). */
  private async learnHosts(entries: readonly GitNotebookEntry[]): Promise<void> {
    const resolve = this.options.resolveSshHost;
    if (!resolve) return;
    const hosts = new Set<string>();
    for (const entry of entries) {
      const parts = remoteParts(entry.remote);
      if (parts?.protocol === 'ssh' && parts.host && !this.webHosts.has(parts.host)) {
        hosts.add(parts.host);
      }
    }
    await Promise.all(
      [...hosts].map(async (host) => {
        this.webHosts.set(host, await resolve(host).catch(() => host));
      }),
    );
  }

  private view(entry: GitNotebookEntry, hasToken: boolean): GitNotebookView {
    const parts = remoteParts(entry.remote);
    return {
      localId: entry.localId,
      notebookId: entry.notebookId,
      ...(entry.salt !== undefined ? { salt: entry.salt } : {}),
      name: entry.name,
      pendingName: entry.pendingName ?? null,
      create: entry.create,
      remote: redactRemote(entry.remote),
      repository: repositoryName(entry.remote),
      host: parts?.host || 'this Mac',
      webHost:
        parts?.protocol === 'ssh'
          ? (this.webHosts.get(parts.host) ?? parts.host)
          : (parts?.host ?? ''),
      branch: entry.branch,
      dir: entry.dir,
      pushDelayS: entry.pushDelayS,
      pullEveryMin: entry.pullEveryMin,
      sign: entry.sign !== false,
      author: entry.author ?? null,
      github: entry.github ? noReplyIdentity(entry.github) : null,
      hasToken,
      filterIgnored: entry.filterIgnored === true,
    };
  }

  // --- add and remove ---

  /**
   * Settings → Notebooks → Add (A856). Joins the notebook the target holds, or makes one when
   * it holds none and a name is given; asks for a name otherwise. Any repository will do (D61).
   */
  async add(input: {
    readonly remote: unknown;
    readonly branch: unknown;
    readonly dir: unknown;
    readonly name?: unknown;
    /**
     * The notebook's own token from the start (A1171): Penmoss's GitHub sign-in, when the
     * repository was picked with it. Main passes it; the page never has it.
     */
    readonly token?: string | null;
  }): Promise<
    GitAnswer<
      | { readonly kind: 'added'; readonly notebook: GitNotebookView; readonly created: boolean }
      | { readonly kind: 'needs-name' }
    >
  > {
    const remote = typeof input.remote === 'string' ? input.remote.trim() : '';
    const parts = remoteParts(remote);
    if (!parts || remote.length > 2000) {
      return {
        ok: false,
        error: refuse(
          'invalid_remote',
          'That is not a git remote: give an https:// or ssh:// URL, or git@host:owner/repo.',
        ),
      };
    }
    if (parts.credentials) {
      return {
        ok: false,
        error: refuse(
          'remote_credentials',
          'The remote has a user name or password in it. Give the remote without it, and the token in its own field.',
        ),
      };
    }
    const branch =
      typeof input.branch === 'string' && input.branch.trim() ? input.branch.trim() : 'main';
    if (!(await this.branchOk(branch))) {
      return {
        ok: false,
        error: refuse('invalid_branch', `“${branch}” is not a branch name git takes.`),
      };
    }
    const dir = cleanDir(input.dir ?? '');
    if (dir === null) {
      return {
        ok: false,
        error: refuse(
          'invalid_dir',
          'The directory must be a path inside the repository, such as docs/notes.',
        ),
      };
    }
    const name =
      typeof input.name === 'string' && input.name.trim()
        ? input.name.trim().slice(0, MAX_NAME)
        : null;
    const registry = await this.store.registry();
    if (
      registry.notebooks.some(
        (each) => each.remote === remote && each.branch === branch && each.dir === dir,
      )
    ) {
      return {
        ok: false,
        error: refuse('notebook_exists', 'This notebook is on this Mac already.'),
      };
    }
    const localId = ulid(this.now());
    const draft: GitNotebookEntry = {
      localId,
      notebookId: '0'.repeat(26),
      name: name ?? '',
      create: false,
      remote,
      branch,
      dir,
      pushDelayS: CADENCE.pushDelayS,
      pullEveryMin: CADENCE.pullEveryMin,
      cadence: 2,
      added: new Date(this.now()).toISOString(),
    };
    const token = typeof input.token === 'string' && isTokenText(input.token) ? input.token : null;
    if (token !== null && !(await this.store.setSecret(`token:${localId}`, token))) {
      return {
        ok: false,
        error: refuse(
          'no_keychain',
          'Penmoss could not keep the token: the Keychain is not available.',
        ),
      };
    }
    const forget = async () => {
      if (token !== null)
        await this.store.setSecret(`token:${localId}`, null).catch(() => undefined);
    };
    const transport = this.transportFor(draft);
    try {
      await transport.init();
      const head = await transport.fetch();
      const root = dir ? `${dir}/` : '';
      const info = head
        ? (await transport.read(head, [`${root}.penmoss/notebook.json`])).get(
            `${root}.penmoss/notebook.json`,
          )
        : undefined;
      let notebookId: string;
      let notebookName: string;
      let salt: string | undefined;
      let create = false;
      if (info) {
        const parsed = JSON.parse(new TextDecoder().decode(info)) as {
          id?: unknown;
          name?: unknown;
          salt?: unknown;
        };
        if (typeof parsed.id !== 'string' || !NOTEBOOK_ID.test(parsed.id)) {
          throw new GitTransportError(
            'git',
            'The target holds a notebook.json Penmoss cannot read.',
          );
        }
        notebookId = parsed.id;
        // The imported workspace's notebook keeps its ids unsalted (A1021): the page derives
        // its Journal with this.
        if (typeof parsed.salt === 'string') salt = parsed.salt;
        notebookName =
          typeof parsed.name === 'string' && parsed.name
            ? parsed.name.slice(0, MAX_NAME)
            : 'Notebook';
      } else {
        if (!name) {
          await rm(this.cloneDir(localId), { recursive: true, force: true });
          this.transports.delete(localId);
          await forget();
          return { ok: true, value: { kind: 'needs-name' } };
        }
        notebookId = ulid(this.now());
        notebookName = name;
        create = true;
      }
      if (registry.notebooks.some((each) => each.notebookId === notebookId)) {
        await rm(this.cloneDir(localId), { recursive: true, force: true });
        this.transports.delete(localId);
        await forget();
        return {
          ok: false,
          error: refuse(
            'notebook_exists',
            `The notebook “${notebookName}” is on this Mac already.`,
          ),
        };
      }
      const entry: GitNotebookEntry = {
        ...draft,
        notebookId,
        ...(salt !== undefined ? { salt } : {}),
        name: notebookName,
        create,
        ...(transport.notes.filterIgnored ? { filterIgnored: true } : {}),
      };
      await this.store.change((current) => ({
        version: 1,
        notebooks: [...current.notebooks, entry],
      }));
      await this.learnHosts([entry]);
      return {
        ok: true,
        value: { kind: 'added', notebook: this.view(entry, token !== null), created: create },
      };
    } catch (error) {
      await rm(this.cloneDir(localId), { recursive: true, force: true }).catch(() => undefined);
      this.transports.delete(localId);
      await forget();
      return { ok: false, error: this.refusal(error) };
    }
  }

  /**
   * Remove (A856): asks the Mac's owner first, then forgets the clone and its secrets. The page
   * says how many changes are not pushed (notes, and the folder tree as one: its engine knows,
   * main does not): with any, or
   * when it cannot tell, the owner check says they are lost. The words are main's own, and name
   * the repository, never the notebook's name (the repository sets that).
   */
  async remove(
    localId: unknown,
    unpushed: unknown = 0,
  ): Promise<GitAnswer<{ readonly notebookId: string }>> {
    const entry = await this.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    const repository = repositoryWords(entry.remote);
    const lost =
      typeof unpushed === 'number' && Number.isInteger(unpushed) && unpushed >= 0
        ? unpushed === 0
          ? ''
          : ` and lose ${unpushed} ${unpushed === 1 ? 'change' : 'changes'} never pushed`
        : ' and lose any changes not pushed yet';
    const asked = await this.options.ownerCheck(
      fitWords('remove the git notebook at ', repository, ` from this Mac${lost}`),
    );
    if (!asked.ok) return { ok: false, error: refuse('not_confirmed', asked.message) };
    await this.store.change((registry) => ({
      version: 1,
      notebooks: registry.notebooks.filter((each) => each.localId !== entry.localId),
    }));
    this.transports.get(entry.localId)?.cancel();
    this.transports.delete(entry.localId);
    await rm(this.cloneDir(entry.localId), { recursive: true, force: true });
    await this.store.setSecret(`token:${entry.localId}`, null);
    await this.store.setSecret(`writer:${entry.localId}`, null);
    return { ok: true, value: { notebookId: entry.notebookId } };
  }

  /**
   * Delete for good in a git notebook (D34, A828, A855): the owner check, in main's own words,
   * for one note of one notebook. Only a commit that deletes for good a note confirmed here gets
   * through `op` (the page's own word is not enough); the confirmation goes once its push lands.
   */
  purgeCheck(localId: unknown, noteIds: unknown): Promise<GitAnswer<null>> {
    return this.confirms.purgeCheck(localId, noteIds);
  }

  /**
   * History's restore or revert in a git notebook (A877, A901): the owner check, in main's own
   * words, naming the note as the branch has it, as Android's does. Both are ordinary edits that
   * History undoes, so nothing is recorded: the answer is the page's to wait for.
   */
  restoreCheck(localId: unknown, noteId: unknown, revert: unknown): Promise<GitAnswer<null>> {
    return this.confirms.restoreCheck(localId, noteId, revert);
  }

  /**
   * What "Confirm Delete for good" in Settings would confirm again (A855), named by main from the
   * branch: the notes the last refused sync would have deleted for good, and those confirmed here
   * whose confirmation ran out, not deleted on the branch yet. `confirmedBefore` false: never
   * confirmed on this Mac, so it cannot be confirmed again.
   */
  purgesToConfirm(
    localId: unknown,
    also: unknown = [],
  ): Promise<GitAnswer<readonly PendingPurge[]>> {
    return this.confirms.purgesToConfirm(localId, also);
  }

  /**
   * The cadence and signing, per notebook on this Mac (A825), and its name (Ryan's review of PR
   * #192): `name` is Rename's (written to `notebook.json` by the engine's window at its next
   * sync), `branchName` what a sync found there (another device's rename, or this Mac's landing).
   */
  async update(localId: unknown, patch: unknown): Promise<GitAnswer<GitNotebookView>> {
    if (typeof localId !== 'string' || !LOCAL_ID.test(localId)) {
      return { ok: false, error: refuse('invalid_request', 'No such git notebook.') };
    }
    // Read and written in one turn: a sync's name report never undoes a change made meanwhile.
    const answer = await this.store.serial(async (): Promise<GitAnswer<GitNotebookEntry>> => {
      const registry = await this.store.registry();
      const entry = registry.notebooks.find((each) => each.localId === localId);
      if (!entry || typeof patch !== 'object' || patch === null) {
        return { ok: false, error: refuse('invalid_request', 'No such git notebook.') };
      }
      const patched = this.patched(entry, patch as Record<string, unknown>);
      // Nothing changed (a sync reporting the name it had): no write, and no list sent again.
      if (patched.ok && JSON.stringify(patched.value) !== JSON.stringify(entry)) {
        await this.store.write({
          version: 1,
          notebooks: registry.notebooks.map((each) =>
            each.localId === entry.localId ? patched.value : each,
          ),
        });
        this.options.onChange?.();
      }
      return patched;
    });
    if (!answer.ok) return answer;
    const secrets = await this.store.secrets();
    await this.learnHosts([answer.value]);
    return { ok: true, value: this.view(answer.value, `token:${answer.value.localId}` in secrets) };
  }

  /** `update`'s patch on one entry, or why not. */
  private patched(
    entry: GitNotebookEntry,
    value: Record<string, unknown>,
  ): GitAnswer<GitNotebookEntry> {
    const next: { -readonly [K in keyof GitNotebookEntry]: GitNotebookEntry[K] } = { ...entry };
    if (value['name'] !== undefined) {
      const name = cleanNotebookName(value['name']);
      if (name === null) {
        return { ok: false, error: refuse('invalid_request', 'A notebook needs a name.') };
      }
      next.name = name;
      next.pendingName = name;
    }
    if (value['branchName'] !== undefined) {
      const name = cleanNotebookName(value['branchName']);
      if (name === null) {
        return { ok: false, error: refuse('invalid_request', 'Not a notebook name.') };
      }
      if (next.pendingName === undefined) next.name = name;
      else if (next.pendingName === name) delete next.pendingName;
    }
    if (value['pushDelayS'] !== undefined) {
      const seconds = Number(value['pushDelayS']);
      if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600) {
        return { ok: false, error: refuse('invalid_request', 'Push after: 5 seconds to an hour.') };
      }
      next.pushDelayS = seconds;
    }
    if (value['pullEveryMin'] !== undefined) {
      const minutes = Number(value['pullEveryMin']);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
        return { ok: false, error: refuse('invalid_request', 'Pull every: 1 minute to a day.') };
      }
      next.pullEveryMin = minutes;
    }
    if (value['sign'] !== undefined) {
      if (typeof value['sign'] !== 'boolean') {
        return { ok: false, error: refuse('invalid_request', 'sign is true or false.') };
      }
      if (value['sign']) delete next.sign;
      else next.sign = false;
      this.transports.delete(entry.localId);
    }
    if (value['author'] !== undefined) {
      const author = commitAuthor(value['author']);
      if (author === undefined) {
        return {
          ok: false,
          error: refuse(
            'invalid_request',
            'A commit identity is a name and an email address (such as 1234+you@users.noreply.github.com), on one line each.',
          ),
        };
      }
      if (author === null) delete next.author;
      else next.author = author;
    }
    if (value['tokenUser'] !== undefined) {
      const user = value['tokenUser'];
      if (user !== null && (typeof user !== 'string' || !isTokenUser(user))) {
        return {
          ok: false,
          error: refuse('invalid_request', 'A token user name is letters, digits, ., _ and -.'),
        };
      }
      if (user === null) delete next.tokenUser;
      else next.tokenUser = user;
      this.transports.delete(entry.localId);
    }
    return { ok: true, value: next };
  }

  /**
   * Settings → Notebooks → Use a personal access token (A857): written only, never read back
   * by the page; null forgets it.
   */
  async setToken(localId: unknown, token: unknown): Promise<GitAnswer<null>> {
    const entry = await this.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    if (token !== null && (typeof token !== 'string' || !isTokenText(token.trim()))) {
      return { ok: false, error: refuse('invalid_token', 'That does not look like a token.') };
    }
    const kept = await this.store.setSecret(
      `token:${entry.localId}`,
      token === null ? null : token.trim(),
    );
    if (!kept) {
      return {
        ok: false,
        error: refuse(
          'no_keychain',
          'Penmoss could not keep the token: the Keychain is not available.',
        ),
      };
    }
    this.options.onChange?.();
    return { ok: true, value: null };
  }

  /** The writer's secret (A821), for the page's engine: get, or set once made. */
  async writerSecret(localId: unknown, value?: unknown): Promise<GitAnswer<string | null>> {
    const entry = await this.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    const key = `writer:${entry.localId}`;
    if (value === undefined) return { ok: true, value: await this.store.secret(key) };
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
      return { ok: false, error: refuse('invalid_request', 'Not a writer secret.') };
    }
    // Without the Keychain the writer is new at every launch (A821 keeps that safe).
    if (!(await this.store.setSecret(key, value)))
      this.options.log?.('no Keychain: a new git writer each launch');
    return { ok: true, value: null };
  }

  /** Who commits from this Mac: git's own identity (A825). */
  async identity(): Promise<{ readonly name: string; readonly email: string }> {
    const git = gitRunner({ env: { GIT_DIR: undefined, ...this.options.gitEnv } });
    const read = async (key: string) => {
      for (const scope of ['--global', '--system']) {
        try {
          const value = (await git(['config', scope, '--get', key], { ok: [0, 1] })).stdout
            .toString('utf8')
            .trim();
          if (value) return value;
        } catch {
          // No such file: the next scope.
        }
      }
      return '';
    };
    return {
      name: (await read('user.name')) || 'Penmoss on this Mac',
      email: (await read('user.email')) || 'penmoss@localhost',
    };
  }

  private async branchOk(branch: string): Promise<boolean> {
    if (branch.startsWith('-') || branch.length > 200) return false;
    try {
      const done = await gitRunner({ env: { GIT_DIR: undefined, ...this.options.gitEnv } })(
        ['check-ref-format', '--branch', branch],
        { ok: [0, 1, 128] },
      );
      return done.code === 0;
    } catch {
      return false;
    }
  }

  /**
   * Who commits a notebook's next commit (#170 F3, F6): its own identity when it has one, else
   * git's, read again for each commit, so a changed `user.email` applies without a relaunch.
   */
  private async authorOf(localId: string): Promise<{ name: string; email: string }> {
    const entry = await this.store.entry(localId);
    if (entry?.author) return entry.author;
    const account = entry ? await this.githubOf(entry) : null;
    return account ? noReplyIdentity(account) : this.identity();
  }

  /** When each notebook's GitHub account was last asked for and not learned. */
  private readonly accountMisses = new Map<string, number>();

  /**
   * The GitHub account a notebook on github.com pushes as (PEN-399), learned once and kept in its
   * entry; null for another host, or while none says (asked again after `ACCOUNT_RETRY_MS`, or
   * at once when `now`).
   */
  private async githubOf(entry: GitNotebookEntry, now = false): Promise<GitHubAccount | null> {
    if (entry.github) return entry.github;
    const learn = this.options.githubAccount;
    if (!learn || !(await this.onGitHub(entry))) return null;
    const missed = this.accountMisses.get(entry.localId);
    if (!now && missed !== undefined && this.now() - missed < ACCOUNT_RETRY_MS) return null;
    const account = await learn(entry, await this.store.token(entry)).catch(() => null);
    if (!account) {
      this.accountMisses.set(entry.localId, this.now());
      return null;
    }
    this.accountMisses.delete(entry.localId);
    const github = { id: account.id, login: account.login, name: account.name ?? null };
    await this.store.change((registry) => ({
      version: 1,
      notebooks: registry.notebooks.map((each) =>
        each.localId === entry.localId ? { ...each, github } : each,
      ),
    }));
    this.options.log?.(
      `git notebook ${entry.localId} commits as ${account.login}'s no-reply address`,
    );
    this.options.onChange?.();
    return github;
  }

  /** Whether a notebook's remote is on github.com, an SSH alias for it included (A1565). */
  private async onGitHub(entry: GitNotebookEntry): Promise<boolean> {
    const parts = remoteParts(entry.remote);
    if (!parts?.host) return false;
    if (parts.protocol === 'ssh') await this.learnHosts([entry]);
    const host =
      parts.protocol === 'ssh' ? (this.webHosts.get(parts.host) ?? parts.host) : parts.host;
    return host.toLowerCase() === 'github.com';
  }

  /**
   * GitHub refused a push as GH007 (PEN-399): its commits carry an email the account keeps
   * private. With the account known, the notebook commits as its no-reply address from now on
   * (its own identity keeps its name), and true makes the engine build the commit again and push
   * it in the same sync. False when it already did, or the account is not known.
   */
  private async privateEmailRefused(localId: string, error: unknown): Promise<boolean> {
    if (!(error instanceof GitTransportError)) return false;
    if (!isPrivateEmailRefusal(error.hostMessage ?? error.message)) return false;
    const entry = await this.store.entry(localId);
    if (!entry) return false;
    const account = await this.githubOf(entry, true);
    if (!account) return false;
    const email = noReplyEmail(account);
    if (entry.author && !isNoReplyEmail(entry.author.email)) {
      const author = { name: entry.author.name, email };
      await this.store.change((registry) => ({
        version: 1,
        notebooks: registry.notebooks.map((each) =>
          each.localId === localId ? { ...each, author } : each,
        ),
      }));
      this.options.log?.(`git notebook ${localId}: GH007, now commits as the no-reply address`);
      this.options.onChange?.();
      return true;
    }
    // No identity of its own: `githubOf` has just learned the account, so the next commit is
    // already the no-reply address; true only when this push's was not.
    return !entry.author && !entry.github;
  }

  private transportFor(entry: GitNotebookEntry): NodeGitTransport {
    const known = this.transports.get(entry.localId);
    if (known) return known;
    const author = () => this.authorOf(entry.localId);
    const transport = new NodeGitTransport({
      gitDir: join(this.cloneDir(entry.localId), 'repo.git'),
      remote: entry.remote,
      branch: entry.branch,
      root: entry.dir ? `${entry.dir}/` : '',
      author,
      token: () => this.store.token(entry),
      ...(entry.tokenUser ? { tokenUser: entry.tokenUser } : {}),
      ...(entry.sign === false ? { sign: false } : {}),
      // Nobody answers a signer's prompt from a sync in the background (A838).
      signTimeoutMs: 15_000,
      platform: this.options.platform,
      ...(this.options.gitEnv ? { env: this.options.gitEnv } : {}),
    });
    this.transports.set(entry.localId, transport);
    return transport;
  }

  /** A git failure as the page shows it: the code, our words, the host's (A824). */
  refusal(error: unknown): GitRefusal {
    if (error instanceof Refused) return refuse(error.code, error.message);
    if (error instanceof GitTransportError) {
      return refuse(error.code, error.message, error.hostMessage);
    }
    return refuse('git', error instanceof Error ? error.message : String(error));
  }

  /**
   * One transport call for the page's engine (A836, A853). Arguments are checked here, never
   * trusted from the page.
   */
  async op(localId: unknown, op: unknown, args: unknown): Promise<GitAnswer<unknown>> {
    const entry = await this.store.entry(localId);
    if (!entry) return { ok: false, error: refuse('not_found', 'No such git notebook.') };
    // Every GitTransport call but `remoteHead`, which only the CLI's sync asks (A836).
    if (!isTransportOp(op)) {
      return { ok: false, error: refuse('invalid_request', 'Unknown git call.') };
    }
    const call = op;
    const list = Array.isArray(args) ? (args as unknown[]) : [];
    if (remoteParts(entry.remote)?.credentials !== false) {
      return {
        ok: false,
        error: refuse('remote_credentials', 'The remote has a user name or password in it.'),
      };
    }
    try {
      const transport = this.transportFor(entry);
      await transport.init();
      return { ok: true, value: await this.run(transport, call, list, entry) };
    } catch (error) {
      return { ok: false, error: this.refusal(error) };
    }
  }

  private run(
    transport: NodeGitTransport,
    op: TransportOp,
    args: readonly unknown[],
    entry: GitNotebookEntry,
  ): Promise<unknown> {
    // The arguments are checked in `runTransportOp`, the same checks the relay makes (PEN-198).
    return runTransportOp(transport, op, args, {
      pushRefused: (error) => this.privateEmailRefused(entry.localId, error),
      afterFetch: async () => {
        if (transport.notes.filterIgnored && entry.filterIgnored !== true) {
          await this.store.change((registry) => ({
            version: 1,
            notebooks: registry.notebooks.map((each) =>
              each.localId === entry.localId ? { ...each, filterIgnored: true } : each,
            ),
          }));
        }
      },
      // Delete for good only for notes the owner confirmed here (A855).
      beforeCommit: async (head, changes, message) => {
        const purges = await commitPurges(
          transport,
          entry.dir ? `${entry.dir}/` : '',
          head,
          changes,
        );
        this.guard.check(entry.localId, purges, entry.purges ?? [], message);
        return purges;
      },
      afterCommit: (commit, purges) => {
        this.guard.committed(
          entry.localId,
          commit,
          (purges as Awaited<ReturnType<typeof commitPurges>>).added,
        );
      },
      afterPush: async (commit, pushed) => {
        // Those purges are on the branch: their confirmations are spent.
        const spent = this.guard.pushed(entry.localId, commit, pushed);
        if (spent) {
          await this.store.change((registry) => ({
            version: 1,
            notebooks: registry.notebooks.map((each) => {
              if (each.localId !== entry.localId || !each.purges) return each;
              const left = each.purges.filter((one) => !spent.has(one.id));
              const next = { ...each };
              if (left.length > 0) next.purges = left;
              else delete (next as { purges?: unknown }).purges;
              return next;
            }),
          }));
        }
      },
    });
  }

  /** Stops every git of a notebook now (Sync now while one hangs; quitting). */
  cancel(localId: string): void {
    this.transports.get(localId)?.cancel();
  }
}

/**
 * The entry as an agent's clone takes it (PEN-399): its own identity, else its GitHub account's
 * no-reply address, so the clone's commits never go as git's private `user.email` either.
 */
function withDefaultAuthor(entry: GitNotebookEntry): GitNotebookEntry {
  if (entry.author || !entry.github) return entry;
  return { ...entry, author: noReplyIdentity(entry.github) };
}

/**
 * A notebook's own commit identity from the page (#170 F6): a name and an email on one line each;
 * null takes it away (git's own again); undefined when it is neither.
 */
export function commitAuthor(value: unknown): { name: string; email: string } | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'object') return undefined;
  const { name, email } = value as Record<string, unknown>;
  if (typeof name !== 'string' || typeof email !== 'string') return undefined;
  const cleanName = name.trim();
  const cleanEmail = email.trim();
  // Plain text only: no NUL, control, bidi or format character (#174 review).
  if (!validCommitName(cleanName) || !validCommitEmail(cleanEmail)) return undefined;
  return { name: cleanName, email: cleanEmail };
}
