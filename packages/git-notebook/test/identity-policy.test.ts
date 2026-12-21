/**
 * Shared commit-identity and GH007 recovery policy tests (PEN-399, PEN-415).
 */
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_RETRY_MS,
  CommitIdentityPolicy,
  isGitHubRemote,
  resolveRemoteHost,
  type CommitAuthor,
  type CommitIdentityEntry,
  type GitHubAccount,
} from '../src/identity';
import { GitTransportError } from '../src/transport';

const RYAN: GitHubAccount = { id: 1234, login: 'ryan', name: 'Ryan H' };
const FALLBACK: CommitAuthor = { name: 'Git User', email: 'ryan@private.invalid' };

function makePolicy(opts: {
  entries: Map<string, CommitIdentityEntry>;
  learn?: (entry: CommitIdentityEntry) => Promise<GitHubAccount | null>;
  resolveSshHost?: (host: string) => Promise<string>;
  now?: () => number;
}) {
  const savedGithub: Array<{ localId: string; account: GitHubAccount }> = [];
  const savedAuthor: Array<{ localId: string; author: CommitAuthor }> = [];
  const policy = new CommitIdentityPolicy<CommitIdentityEntry>({
    readEntry: (id) => Promise.resolve(opts.entries.get(id) ?? null),
    saveGithub: (localId, account) => {
      savedGithub.push({ localId, account });
      const cur = opts.entries.get(localId);
      if (cur) opts.entries.set(localId, { ...cur, github: account });
      return Promise.resolve();
    },
    saveAuthor: (localId, author) => {
      savedAuthor.push({ localId, author });
      const cur = opts.entries.get(localId);
      if (cur) opts.entries.set(localId, { ...cur, author });
      return Promise.resolve();
    },
    learnAccount: opts.learn,
    fallbackIdentity: () => Promise.resolve(FALLBACK),
    resolveSshHost: opts.resolveSshHost,
    now: opts.now,
  });
  return { policy, savedGithub, savedAuthor };
}

describe('resolveRemoteHost and isGitHubRemote', () => {
  it('recognises HTTPS, SSH and SSH-aliased github.com remotes and ignores local/other hosts', async () => {
    const resolve = (host: string) => Promise.resolve(host === 'github-work' ? 'github.com' : host);

    expect(await resolveRemoteHost('https://github.com/o/r.git', resolve)).toBe('github.com');
    expect(await resolveRemoteHost('git@github-work:o/r.git', resolve)).toBe('github.com');
    expect(await resolveRemoteHost('file:///tmp/repo.git', resolve)).toBeNull();

    expect(await isGitHubRemote('https://github.com/o/r.git', resolve)).toBe(true);
    expect(await isGitHubRemote('git@github.com:o/r.git', resolve)).toBe(true);
    expect(await isGitHubRemote('git@github-work:o/r.git', resolve)).toBe(true);
    expect(await isGitHubRemote('git@gitlab.com:o/r.git', resolve)).toBe(false);
    expect(await isGitHubRemote('file:///tmp/repo.git', resolve)).toBe(false);
  });
});

describe('CommitIdentityPolicy', () => {
  it('uses GitHub no-reply address for an SSH alias pointing to github.com and caches it', async () => {
    const entries = new Map<string, CommitIdentityEntry>([
      ['n1', { localId: 'n1', remote: 'git@github-work:ryan/notes.git' }],
    ]);
    let learnCalls = 0;
    const { policy, savedGithub } = makePolicy({
      entries,
      learn: () => {
        learnCalls++;
        return Promise.resolve(RYAN);
      },
      resolveSshHost: (host) => Promise.resolve(host === 'github-work' ? 'github.com' : host),
    });

    const first = await policy.authorFor('n1');
    expect(first).toEqual({ name: 'Ryan H', email: '1234+ryan@users.noreply.github.com' });
    expect(savedGithub).toEqual([{ localId: 'n1', account: RYAN }]);

    // Second call uses persisted/cached GitHub account without re-querying.
    const second = await policy.authorFor('n1');
    expect(second).toEqual(first);
    expect(learnCalls).toBe(1);
  });

  it('never asks GitHub for non-GitHub remotes and falls back to git identity', async () => {
    const entries = new Map<string, CommitIdentityEntry>([
      ['n1', { localId: 'n1', remote: 'https://gitlab.com/ryan/notes.git' }],
    ]);
    let learnCalls = 0;
    const { policy } = makePolicy({
      entries,
      learn: () => {
        learnCalls++;
        return Promise.resolve(RYAN);
      },
    });

    expect(await policy.authorFor('n1')).toEqual(FALLBACK);
    expect(learnCalls).toBe(0);
  });

  it('backs off account learning for ACCOUNT_RETRY_MS after a miss, unless forced on GH007', async () => {
    let clock = 1_000;
    const entries = new Map<string, CommitIdentityEntry>([
      ['n1', { localId: 'n1', remote: 'https://github.com/ryan/notes.git' }],
    ]);
    let available: GitHubAccount | null = null;
    let calls = 0;
    const { policy } = makePolicy({
      entries,
      learn: () => {
        calls++;
        return Promise.resolve(available);
      },
      now: () => clock,
    });

    expect(await policy.authorFor('n1')).toEqual(FALLBACK);
    expect(calls).toBe(1);

    // Within ACCOUNT_RETRY_MS: skips learning.
    available = RYAN;
    clock += ACCOUNT_RETRY_MS - 1;
    expect(await policy.authorFor('n1')).toEqual(FALLBACK);
    expect(calls).toBe(1);

    // Forced on GH007: bypasses backoff immediately and returns true to retry in same sync.
    const gh007 = new GitTransportError('refused', 'rejected', 'GH007: private email');
    expect(await policy.privateEmailRefused('n1', FALLBACK, gh007)).toBe(true);
    expect(calls).toBe(2);
    expect(await policy.authorFor('n1')).toEqual({
      name: 'Ryan H',
      email: '1234+ryan@users.noreply.github.com',
    });
  });

  it('rewrites an explicit private author on GH007 and refuses to loop when already no-reply', async () => {
    const entries = new Map<string, CommitIdentityEntry>([
      [
        'n1',
        {
          localId: 'n1',
          remote: 'git@github-work:ryan/notes.git',
          author: { name: 'Custom Name', email: 'ryan@private.invalid' },
        },
      ],
    ]);
    const { policy, savedAuthor } = makePolicy({
      entries,
      learn: () => Promise.resolve(RYAN),
      resolveSshHost: (host) => Promise.resolve(host === 'github-work' ? 'github.com' : host),
    });

    const gh007 = new GitTransportError('refused', 'rejected', 'GH007: private email');
    // Explicit private identity is used before refusal.
    const used = await policy.authorFor('n1');
    expect(used).toEqual({ name: 'Custom Name', email: 'ryan@private.invalid' });

    // On GH007, author's email flips to no-reply while preserving the custom name.
    expect(await policy.privateEmailRefused('n1', used, gh007)).toBe(true);
    expect(savedAuthor).toEqual([
      {
        localId: 'n1',
        author: { name: 'Custom Name', email: '1234+ryan@users.noreply.github.com' },
      },
    ]);

    // If the commit already used a no-reply email, never retry again.
    const nextUsed = await policy.authorFor('n1');
    expect(await policy.privateEmailRefused('n1', nextUsed, gh007)).toBe(false);

    // Non-GH007 or non-transport errors return false.
    expect(
      await policy.privateEmailRefused('n1', FALLBACK, new GitTransportError('auth', 'denied')),
    ).toBe(false);
    expect(await policy.privateEmailRefused('n1', FALLBACK, new Error('GH007'))).toBe(false);
  });
});
