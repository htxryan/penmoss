/**
 * The person's GitHub token on the Mac (T57, A1010–A1012) and updates read with it (A1015): kept
 * sealed, checked when saved, never kept when GitHub refuses it; Send feedback filed with it
 * against the fake GitHub, once per submission across restarts; the updater waiting for it.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOKEN_MESSAGES } from '@penmoss/core/feedback-github';
import { FakeFeedbackGitHub } from '@penmoss/test-kit/fake-github-feedback';
import { GitHubToken } from '../../src/github-token';

const TOKEN = 'fake-feedback-token';
let dir: string;
let fake: FakeFeedbackGitHub;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'penmoss-github-token-'));
  fake = new FakeFeedbackGitHub();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A seal that is not the clear text, as safeStorage's is not. */
const seal = (plain: string) => Promise.resolve(`sealed:${Buffer.from(plain).toString('base64')}`);
const unseal = (sealed: string) =>
  Promise.resolve(Buffer.from(sealed.replace(/^sealed:/, ''), 'base64').toString());

function store(options: { keychain?: boolean; onChange?: () => void } = {}) {
  return new GitHubToken({
    dir,
    seal: options.keychain === false ? () => Promise.resolve(null) : seal,
    unseal,
    fetch: fake.fetch,
    api: fake.base,
    ...(options.onChange ? { onChange: options.onChange } : {}),
  });
}

describe('GitHubToken (A1012)', () => {
  it('keeps a token GitHub accepts, sealed, and says whose it is but never what it is', async () => {
    const changed = vi.fn();
    const tokens = store({ onChange: changed });
    expect(await tokens.status()).toEqual({
      accounts: [],
      saved: false,
      login: null,
      problem: null,
      keychain: true,
      signedIn: false,
    });
    const saved = await tokens.save(` ${TOKEN}\n`);
    expect(saved).toMatchObject({ ok: true, note: null });
    expect(changed).toHaveBeenCalledOnce();
    const status = await tokens.status();
    expect(status).toEqual({
      accounts: [{ login: 'htxryan', primary: true, signedIn: false, problem: null }],
      saved: true,
      login: 'htxryan',
      problem: null,
      keychain: true,
      signedIn: false,
    });
    expect(JSON.stringify(status)).not.toContain(TOKEN);
    const onDisk = await readFile(join(dir, 'github-token.json'), 'utf8');
    expect(onDisk).not.toContain(TOKEN);
    // A new launch reads it back.
    expect(await store().token()).toBe(TOKEN);
  });

  it('refuses, in plain words, a token GitHub does not accept or that cannot open issues', async () => {
    const tokens = store();
    expect(await tokens.save('ghp_wrong')).toEqual({ ok: false, message: TOKEN_MESSAGES.invalid });
    fake.fail('/repos/htxryan/penmoss', 404, 1, { message: 'Not Found' }, {}, { method: 'GET' });
    expect(await tokens.save(TOKEN)).toEqual({ ok: false, message: TOKEN_MESSAGES.cannotFile });
    expect(await tokens.token()).toBeNull();
    expect(await tokens.save('two words')).toMatchObject({ ok: false });
  });

  it('keeps Sign in with GitHub’s token without the feedback check, and marks it refused (T82, A1171)', async () => {
    const changed = vi.fn();
    const tokens = store({ onChange: changed });
    expect(await tokens.saveSignedIn('gho_signedin', 'ryan')).toBe(true);
    // GitHub was not asked about the feedback repository.
    expect(fake.calls).toEqual([]);
    expect(await tokens.status()).toEqual({
      accounts: [{ login: 'ryan', primary: true, signedIn: true, problem: null }],
      saved: true,
      login: 'ryan',
      problem: null,
      keychain: true,
      signedIn: true,
    });
    // A new launch knows it came from Sign in with GitHub.
    expect((await store().status()).signedIn).toBe(true);
    expect(await readFile(join(dir, 'github-token.json'), 'utf8')).not.toContain('gho_signedin');
    await tokens.refused();
    expect((await tokens.status()).problem).toMatch(/Sign in again/);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(await tokens.saveSignedIn('two words', null)).toBe(false);
    expect(await store({ keychain: false }).saveSignedIn('gho_x', null)).toBe(false);
  });

  it('keeps nothing without the Keychain', async () => {
    const tokens = store({ keychain: false });
    expect(await tokens.save(TOKEN)).toMatchObject({ ok: false, message: /Keychain/ });
    expect((await tokens.status()).keychain).toBe(false);
  });

  it('removes it', async () => {
    const tokens = store();
    await tokens.save(TOKEN);
    expect((await tokens.remove()).saved).toBe(false);
    expect(await store().token()).toBeNull();
  });

  it('keeps a work account beside a personal one, the first for Send Feedback (A1617)', async () => {
    const tokens = store();
    // A Mac signed in before A1617: one account, where it always was.
    expect(await tokens.saveSignedIn('gho_personal', 'htxryan')).toBe(true);
    expect(await tokens.saveSignedIn('gho_work', 'ryan-work')).toBe(true);
    const status = await tokens.status();
    expect(status.accounts).toEqual([
      { login: 'htxryan', primary: true, signedIn: true, problem: null },
      { login: 'ryan-work', primary: false, signedIn: true, problem: null },
    ]);
    expect(status.login).toBe('htxryan');
    expect(await tokens.token()).toBe('gho_personal');
    expect(await tokens.token('ryan-work')).toBe('gho_work');
    const onDisk = await readFile(join(dir, 'github-token.json'), 'utf8');
    expect(onDisk).not.toContain('gho_work');
    // The first account stays where one account always was.
    expect(JSON.parse(onDisk)).toMatchObject({
      login: 'htxryan',
      others: [{ login: 'ryan-work' }],
    });

    // Signing in again as the work account renews it, still second.
    await tokens.saveSignedIn('gho_work2', 'ryan-work');
    expect(await store().token('ryan-work')).toBe('gho_work2');
    expect((await tokens.status()).accounts).toHaveLength(2);

    // A refusal marks that account alone.
    await tokens.refused('ryan-work');
    const marked = (await tokens.status()).accounts;
    expect(marked[0]!.problem).toBeNull();
    expect(marked[1]!.problem).toMatch(/Sign in again/);

    // Use for Send Feedback, then Sign Out of the first: Send Feedback moves to the next.
    expect((await tokens.makePrimary('ryan-work')).login).toBe('ryan-work');
    expect(await store().token()).toBe('gho_work2');
    const left = await tokens.remove('ryan-work');
    expect(left.accounts).toEqual([
      { login: 'htxryan', primary: true, signedIn: true, problem: null },
    ]);
    expect(await store().token()).toBe('gho_personal');
    expect(await tokens.token('ryan-work')).toBeNull();
  });
});
