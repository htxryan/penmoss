/**
 * One git notebook's clone on this machine: `~/.penmoss/git/<localId>/` holds a bare partial
 * clone (`repo.git`) and the notebook's state, under a lock shared by the CLI and the local MCP
 * server. Its token and writer secret are in the keychain or `~/.penmoss/credentials.json`.
 */
import {
  GitNotebookEngine,
  type GitTransport,
  type SyncReport,
  type WriterSecrets,
} from '@penmoss/git-notebook';
import {
  FileStorage,
  gitHubCredential,
  gitUserIdentity,
  lockNotebook,
  NodeGitTransport,
  redactRemote,
  remoteParts,
  sshHostResolver,
  type GitAuthor,
} from '@penmoss/git-notebook/node';
import {
  CommitIdentityPolicy,
  type CommitIdentityEntry,
  type GitHubAccount,
} from '@penmoss/git-notebook/identity';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CliError, EXIT } from '../errors';
import type { NotebookEntry, NotebookSyncSummary, TokenStore } from '../io';
import { cliError } from './errors';
import { renamedTo, type NotebookRegistry, type StoredNotebook } from './registry';
import { bestEffort } from '@penmoss/core/best-effort';

/** How long signing may wait where nobody can answer it (the local MCP, a detached sync). */
const SIGN_UNATTENDED_MS = 5_000;

/** What the CLI asks of a clone's transport beyond the engine's: `NodeGitTransport`'s. */
export interface CloneTransport extends GitTransport {
  init(): Promise<void>;
  readonly notes: { readonly filterIgnored: boolean };
  remoteHead(): Promise<string | null>;
  storeBytes(): Promise<number>;
  cancel(): void;
}

/** Where a clone's transport points, and who commits, for `ClonesOptions.transport`. */
export interface CloneTarget {
  readonly remote: string;
  readonly branch: string;
  readonly root: string;
  readonly author: () => Promise<GitAuthor>;
}

/** A clone opened: its engine over system git, and its state on disk. */
export interface OpenedClone {
  readonly engine: GitNotebookEngine;
  readonly transport: CloneTransport;
  readonly storage: FileStorage;
}

export interface ClonesOptions {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly gitEnv?: Readonly<Record<string, string | undefined>>;
  readonly lockWaitMs?: number;
  /** Whether a person is at this machine's terminal: only then does signing get its full minute. */
  readonly terminal?: () => boolean;
  /**
   * For the tests of what is the CLI's, not git's: each clone over another transport (an
   * in-memory one, A1516). Absent, system git.
   */
  readonly transport?: (target: CloneTarget) => CloneTransport;
  /**
   * The GitHub account a token belongs to (`GET /user`, PEN-399), for a notebook on github.com's
   * no-reply address. Absent, none is asked and commits go as git's identity.
   */
  readonly githubAccount?: (token: string) => Promise<GitHubAccount | null>;
  /**
   * Resolves an SSH remote's host alias (`ssh -G`, A1565) so GitHub SSH aliases receive the
   * GitHub token and commit with the account's no-reply address (PEN-415). Default `sshHostResolver()`.
   */
  readonly resolveSshHost?: ((host: string) => Promise<string>) | undefined;
}

type AnyEntry = StoredNotebook | (NotebookEntry & { author: StoredNotebook['author'] });

interface CloneIdentityEntry extends CommitIdentityEntry {
  readonly writerLabel: string;
}

function toIdentityEntry(entry: AnyEntry): CloneIdentityEntry {
  return {
    localId: entry.localId,
    remote: entry.remote,
    author: 'identity' in entry ? entry.identity : undefined,
    github: 'github' in entry ? entry.github : undefined,
    writerLabel: entry.writer.label,
  };
}

/** The clones under `home`, and what opening, syncing and locking one takes. */
export class Clones {
  /** Set by `penmoss mcp`: nobody at a terminal answers for it, whatever stdin is. */
  unattended = false;
  private readonly identityPolicy: CommitIdentityPolicy<CloneIdentityEntry>;

  constructor(
    private readonly options: ClonesOptions,
    readonly secrets: TokenStore,
    private readonly registry: NotebookRegistry,
  ) {
    const resolveSshHost = options.resolveSshHost ?? sshHostResolver();
    this.identityPolicy = new CommitIdentityPolicy<CloneIdentityEntry>({
      readEntry: async (localId) => {
        const stored = (await this.registry.read().catch(() => null))?.notebooks.find(
          (each) => each.localId === localId,
        );
        return stored ? toIdentityEntry(stored) : null;
      },
      saveGithub: async (localId, github) => {
        await bestEffort(
          this.registry.change((registry) => ({
            ...registry,
            notebooks: registry.notebooks.map((each) =>
              each.localId === localId ? { ...each, github } : each,
            ),
          })),
        );
      },
      saveAuthor: async (localId, identity) => {
        await this.registry.change((registry) => ({
          ...registry,
          notebooks: registry.notebooks.map((each) =>
            each.localId === localId ? { ...each, identity } : each,
          ),
        }));
      },
      ...(options.githubAccount
        ? {
            learnAccount: async (entry) => {
              const token = (await this.tokenOf(entry)) ?? (await this.gitSignIn(entry));
              return token ? options.githubAccount!(token) : null;
            },
          }
        : {}),
      fallbackIdentity: (entry) => this.gitIdentity(entry?.writerLabel ?? 'Penmoss CLI'),
      resolveSshHost,
    });
  }

  dir(entry: { localId: string }): string {
    return join(this.options.home, 'git', entry.localId);
  }

  gitDir(entry: { localId: string }): string {
    return join(this.dir(entry), 'repo.git');
  }

  tokenKey(entry: { localId: string }): string {
    return `token:${entry.localId}`;
  }

  writerKey(entry: { localId: string }): string {
    return `writer:${entry.localId}`;
  }

  private attended(): boolean {
    return !this.unattended && (this.options.terminal?.() ?? false);
  }

  /** git's own identity (global, then system config), or `label` (A825). */
  gitIdentity(label: string): Promise<{ readonly name: string; readonly email: string }> {
    return gitUserIdentity(this.options.gitEnv, label);
  }

  /**
   * The notebook's token: its own saved one, else PENMOSS_GIT_TOKEN, which is only for
   * PENMOSS_GIT_TOKEN_HOST's repositories (github.com unless set; SSH aliases resolved), never
   * sent to another host.
   */
  async tokenOf(entry: { localId: string; remote: string }): Promise<string | null> {
    const saved = (await this.secrets.get(this.tokenKey(entry)).catch(() => null))?.token ?? null;
    if (saved) return saved;
    const fromEnv = this.options.env['PENMOSS_GIT_TOKEN']?.trim();
    if (!fromEnv) return null;
    const host = (this.options.env['PENMOSS_GIT_TOKEN_HOST']?.trim() || 'github.com').toLowerCase();
    const remoteHost = await this.identityPolicy.remoteHost(entry.remote);
    return remoteHost === host ? fromEnv : null;
  }

  /**
   * git's own GitHub sign-in, for a notebook with no token (PEN-425): what git pushes with, so
   * the account behind it is the one GitHub checks the commits' email against. HTTPS only: an SSH
   * key can be another account's.
   */
  private async gitSignIn(entry: { remote: string }): Promise<string | null> {
    if (remoteParts(entry.remote)?.protocol !== 'https') return null;
    const answer = await gitHubCredential({
      gitEnv: this.options.gitEnv ?? null,
      path: new URL(entry.remote).pathname.slice(1),
    });
    return answer.ok ? answer.token : null;
  }

  /** Whether the notebook's remote points at `github.com`, resolving SSH aliases (A1565). */
  isGitHub(entry: { remote: string }): Promise<boolean> {
    return this.identityPolicy.isGitHub(entry.remote);
  }

  private writerSecrets(entry: { localId: string }): WriterSecrets {
    return {
      get: async () => (await this.secrets.get(this.writerKey(entry)))?.token ?? null,
      set: async (secret) => {
        await this.secrets.set(this.writerKey(entry), secret, 'auto');
      },
    };
  }

  transportFor(entry: AnyEntry): CloneTransport {
    let used: GitAuthor | null = null;
    const fallbackEntry = toIdentityEntry(entry);
    const target: CloneTarget = {
      remote: entry.remote,
      branch: entry.branch,
      root: entry.dir ? `${entry.dir}/` : '',
      // Asked before each commit: the notebook's own, read from the registry again (a
      // `notebook set` from another terminal reaches a running `penmoss mcp`, #174 review),
      // else its GitHub account's no-reply address (PEN-399), else git's identity now (#170 F3, F6).
      author: async () => {
        const resolved = await this.identityPolicy.authorFor(entry.localId, fallbackEntry);
        used = { name: resolved.name, email: resolved.email };
        return used;
      },
    };
    const transport = this.options.transport
      ? this.options.transport(target)
      : this.systemTransport(entry, target);
    const push = transport.push.bind(transport);
    transport.push = async (commit) => {
      try {
        return await push(commit);
      } catch (error) {
        if (
          await this.identityPolicy
            .privateEmailRefused(entry.localId, used, error, fallbackEntry)
            .catch(() => false)
        ) {
          return 'rejected';
        }
        throw error;
      }
    };
    return transport;
  }

  private systemTransport(entry: AnyEntry, target: CloneTarget): CloneTransport {
    return new NodeGitTransport({
      ...target,
      gitDir: this.gitDir(entry),
      token: () => this.tokenOf(entry),
      ...('tokenUser' in entry && entry.tokenUser ? { tokenUser: entry.tokenUser } : {}),
      ...('sign' in entry && entry.sign === false ? { sign: false } : {}),
      ...(this.attended() ? {} : { signTimeoutMs: SIGN_UNATTENDED_MS }),
      ...(this.options.gitEnv ? { env: this.options.gitEnv } : {}),
    });
  }

  async open(
    entry: StoredNotebook,
    create?: { id: string; name: string; salt?: string },
  ): Promise<OpenedClone> {
    const transport = this.transportFor(entry);
    await transport.init();
    const storage = new FileStorage(this.dir(entry));
    const engine = await GitNotebookEngine.open({
      transport,
      storage,
      secrets: this.writerSecrets(entry),
      writer: entry.writer,
      ...(create ? { create } : {}),
    });
    return { engine, transport, storage };
  }

  /**
   * Syncs an opened clone, and records in the registry what the sync learnt: the notebook's id
   * and name, and whether the host ignored the partial-clone filter.
   */
  async sync(
    entry: StoredNotebook,
    opened: { engine: GitNotebookEngine; transport: CloneTransport },
    full = false,
    signal?: AbortSignal,
    adding = false,
  ): Promise<NotebookSyncSummary> {
    checkRemote(entry);
    try {
      const report = await opened.engine.sync({ full, ...(signal ? { signal } : {}) });
      // When any process last synced this clone: `penmoss mcp` skips a pull it would repeat.
      await bestEffort(writeFile(this.syncedAtPath(entry), `${new Date().toISOString()}\n`));
      const info = opened.engine.info;
      const filterIgnored = opened.transport.notes.filterIgnored;
      if (
        info &&
        (info.id !== entry.notebookId ||
          info.name !== entry.notebookName ||
          filterIgnored !== (entry.filterIgnored ?? false))
      ) {
        await this.registry.update(entry.name, (each) => ({
          ...renamedTo(each, info.name),
          notebookId: info.id,
          filterIgnored,
        }));
      }
      return summary(entry.name, report, opened.transport);
    } catch (error) {
      throw cliError(error, entry.name, adding);
    }
  }

  private syncedAtPath(entry: { localId: string }): string {
    return join(this.dir(entry), 'synced-at');
  }

  /** When any process last synced this clone, in ms, or null if none has here. */
  async syncedAt(entry: { localId: string }): Promise<number | null> {
    return (await stat(this.syncedAtPath(entry)).catch(() => null))?.mtimeMs ?? null;
  }

  /** Runs `run` holding the clone's lock. */
  async withLock<T>(
    entry: StoredNotebook,
    what: string,
    run: () => Promise<T>,
    waitMs = this.options.lockWaitMs ?? 10_000,
  ): Promise<T> {
    let lock;
    try {
      lock = await lockNotebook(this.dir(entry), what, { waitMs });
    } catch (error) {
      throw cliError(error, entry.name);
    }
    try {
      return await run();
    } finally {
      await lock.release();
    }
  }
}

/** A remote with a user name or password in it is never synced with. */
function checkRemote(entry: StoredNotebook): void {
  if (remoteParts(entry.remote)?.credentials) {
    throw new CliError(
      EXIT.REFUSED,
      'The remote has a user name or password in it, which Penmoss never keeps there.',
      'remote_credentials',
      { remote: redactRemote(entry.remote) },
      [
        `Remove this notebook (penmoss notebook rm ${entry.name}), add it again without them, and save the token with penmoss notebook token <name> -.`,
      ],
    );
  }
}

/** What one sync did, for people and `--json`. */
function summary(name: string, report: SyncReport, transport: CloneTransport): NotebookSyncSummary {
  return {
    name,
    commit: report.commit,
    head: report.head,
    pulled: report.changed.length,
    purged: report.purged.length,
    handEdits: report.handEdits,
    copies: report.copies,
    skipped: report.skipped,
    renderSkipped: report.renderSkipped,
    attempts: report.attempts,
    filterIgnored: transport.notes.filterIgnored,
    warnings: transport.notes.filterIgnored
      ? [
          'The host ignored the partial-clone filter: this machine keeps a full copy of the repository.',
        ]
      : [],
  };
}
