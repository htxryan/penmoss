/**
 * GitHub's API for the CLI: api.github.com, or a suite's stand-in on this machine, and the
 * account a token belongs to (PEN-399).
 */
import { GitHubBrowse } from '@penmoss/git-notebook/github-browse';
import type { GitHubAccount } from '@penmoss/git-notebook/identity';
import { UsageError } from './args';

/** GitHub's API: api.github.com, or a suite's stand-in on this machine (PENMOSS_TEST_GITHUB_API). */
export function githubApi(env: Readonly<Record<string, string | undefined>>): string | null {
  const test = env['PENMOSS_TEST_GITHUB_API'];
  if (!test) return null;
  const url = URL.canParse(test) ? new URL(test) : null;
  if (
    !url ||
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  ) {
    throw new UsageError('PENMOSS_TEST_GITHUB_API must be an http address on this machine');
  }
  return url.origin;
}

/** The account `token` belongs to (`GET /user`); null when GitHub won't say. */
export function githubAccountOf(
  env: Readonly<Record<string, string | undefined>>,
): (token: string) => Promise<GitHubAccount | null> {
  return async (token) => {
    const github = new GitHubBrowse({
      fetch: (url, init) => globalThis.fetch(url, init),
      api: githubApi(env),
    });
    const answer = await github.account(token);
    return answer.ok ? answer.value : null;
  };
}
