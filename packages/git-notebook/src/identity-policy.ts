/**
 * Shared commit-identity and GH007 recovery policy for git notebooks (PEN-399, PEN-415):
 *
 * One portable module owns:
 * - detecting whether a remote points to `github.com` (including `~/.ssh/config` aliases, A1565),
 * - learning and caching a notebook's GitHub account with retry backoff (`ACCOUNT_RETRY_MS`),
 * - choosing the commit author (notebook's explicit identity -> GitHub no-reply -> git fallback),
 * - recovering in the same sync from GitHub's GH007 private-email refusal.
 */
import {
  isNoReplyEmail,
  isPrivateEmailRefusal,
  noReplyEmail,
  noReplyIdentity,
  type GitHubAccount,
} from './identity-core';
import { remoteParts } from './remote';

/** How long a GitHub account that could not be learned waits before it is asked again. */
export const ACCOUNT_RETRY_MS = 10 * 60_000;

export interface CommitAuthor {
  readonly name: string;
  readonly email: string;
}

export interface CommitIdentityEntry {
  readonly localId: string;
  readonly remote: string;
  readonly author?: CommitAuthor | undefined;
  readonly github?: GitHubAccount | undefined;
}

export interface CommitIdentityHost<E extends CommitIdentityEntry> {
  readonly readEntry: (localId: string) => Promise<E | null>;
  readonly saveGithub: (localId: string, account: GitHubAccount) => Promise<void>;
  readonly saveAuthor: (localId: string, author: CommitAuthor) => Promise<void>;
  readonly learnAccount?: ((entry: E) => Promise<GitHubAccount | null>) | undefined;
  readonly fallbackIdentity: (entry: E | null) => Promise<CommitAuthor>;
  readonly resolveSshHost?: ((host: string) => Promise<string>) | undefined;
  readonly now?: (() => number) | undefined;
}

/** Resolves a remote's effective lower-case host (resolving SSH aliases via `resolveSshHost`). */
export async function resolveRemoteHost(
  remote: string,
  resolveSshHost?: (host: string) => Promise<string>,
): Promise<string | null> {
  const parts = remoteParts(remote);
  if (!parts || parts.protocol === 'file' || !parts.host) return null;
  const host =
    parts.protocol === 'ssh' && resolveSshHost
      ? await resolveSshHost(parts.host).catch(() => parts.host)
      : parts.host;
  return host.toLowerCase();
}

/** Whether `remote` points at `github.com`, an SSH host alias for it included (A1565). */
export async function isGitHubRemote(
  remote: string,
  resolveSshHost?: (host: string) => Promise<string>,
): Promise<boolean> {
  return (await resolveRemoteHost(remote, resolveSshHost)) === 'github.com';
}

function isTransportRefusal(error: unknown): error is Error & { readonly hostMessage?: string } {
  return error instanceof Error && error.name === 'GitTransportError';
}

/**
 * Commit identity and GH007 recovery coordinator shared by the Mac app and the CLI.
 */
export class CommitIdentityPolicy<E extends CommitIdentityEntry> {
  private readonly accounts = new Map<string, GitHubAccount>();
  private readonly misses = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly host: CommitIdentityHost<E>) {
    this.now = host.now ?? Date.now;
  }

  /** Effective host name of `remote` (resolving SSH aliases through the host's resolver). */
  remoteHost(remote: string): Promise<string | null> {
    return resolveRemoteHost(remote, this.host.resolveSshHost);
  }

  /** Whether `remote` points at `github.com`, resolving SSH aliases when configured. */
  isGitHub(remote: string): Promise<boolean> {
    return isGitHubRemote(remote, this.host.resolveSshHost);
  }

  /**
   * The GitHub account a notebook on github.com pushes as: from the entry or this run's cache,
   * else learned once through `host.learnAccount` and saved; null for another host or while
   * GitHub does not answer (retried after `ACCOUNT_RETRY_MS`, or at once when `force`).
   */
  async githubOf(entry: E, force = false): Promise<GitHubAccount | null> {
    const known = entry.github ?? this.accounts.get(entry.localId);
    if (known) return known;
    const learn = this.host.learnAccount;
    if (!learn || !(await this.isGitHub(entry.remote))) return null;
    const missed = this.misses.get(entry.localId);
    if (!force && missed !== undefined && this.now() - missed < ACCOUNT_RETRY_MS) return null;
    const account = await learn(entry).catch(() => null);
    if (!account) {
      this.misses.set(entry.localId, this.now());
      return null;
    }
    this.misses.delete(entry.localId);
    const github: GitHubAccount = {
      id: account.id,
      login: account.login,
      name: account.name ?? null,
    };
    this.accounts.set(entry.localId, github);
    await this.host.saveGithub(entry.localId, github);
    return github;
  }

  /**
   * Who commits the notebook's next commit: its own explicit identity, else its GitHub account's
   * no-reply address, else the host's git fallback identity.
   */
  async authorFor(localId: string, fallbackEntry?: E): Promise<CommitAuthor> {
    const entry = (await this.host.readEntry(localId).catch(() => null)) ?? fallbackEntry ?? null;
    if (entry?.author) return entry.author;
    const account = entry ? await this.githubOf(entry) : null;
    if (account) return noReplyIdentity(account);
    return this.host.fallbackIdentity(entry);
  }

  /**
   * Handles a push failure that may be GitHub's GH007 private-email refusal. When the notebook's
   * GitHub account can be learned and the refused commit was not already using a no-reply
   * address, updates any explicit private author to the no-reply address and returns `true` so
   * the transport reports `'rejected'` and the engine rebuilds and pushes in the same sync.
   */
  async privateEmailRefused(
    localId: string,
    used: CommitAuthor | null,
    error: unknown,
    fallbackEntry?: E,
  ): Promise<boolean> {
    if (!isTransportRefusal(error)) return false;
    if (!isPrivateEmailRefusal(error.hostMessage ?? error.message)) return false;
    if (used && isNoReplyEmail(used.email)) return false;
    const entry = (await this.host.readEntry(localId).catch(() => null)) ?? fallbackEntry ?? null;
    if (!entry) return false;
    const hadGithub = Boolean(entry.github);
    const account = await this.githubOf(entry, true);
    if (!account) return false;
    if (entry.author && !isNoReplyEmail(entry.author.email)) {
      await this.host.saveAuthor(localId, {
        name: entry.author.name,
        email: noReplyEmail(account),
      });
      return true;
    }
    return used !== null ? !isNoReplyEmail(used.email) : !entry.author && !hadGithub;
  }
}
