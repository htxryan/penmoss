import { describe, expect, it } from 'vitest';
import {
  gitHubAccount,
  isNoReplyEmail,
  isPrivateEmailRefusal,
  noReplyEmail,
  noReplyIdentity,
} from '../src/identity';

describe('a GitHub account’s no-reply address (PEN-399)', () => {
  it('is made from GET /user’s id and login, and named by its display name', () => {
    const account = gitHubAccount({ id: 1981049, login: 'htxryan', name: ' Ryan ' });
    expect(account).toEqual({ id: 1981049, login: 'htxryan', name: 'Ryan' });
    expect(noReplyEmail(account!)).toBe('1981049+htxryan@users.noreply.github.com');
    expect(noReplyIdentity(account!)).toEqual({
      name: 'Ryan',
      email: '1981049+htxryan@users.noreply.github.com',
    });
    expect(noReplyIdentity({ id: 1, login: 'x', name: null }).name).toBe('x');
  });

  it('refuses what is not an account', () => {
    for (const bad of [
      null,
      'me',
      { id: '1', login: 'a' },
      { id: 1, login: 'a b' },
      { id: -1, login: 'a' },
    ]) {
      expect(gitHubAccount(bad)).toBeNull();
    }
    expect(gitHubAccount({ id: 1, login: 'a', name: 'a‮b' })?.name).toBeNull();
  });

  it('knows a no-reply address and GH007', () => {
    expect(isNoReplyEmail('1+a@users.noreply.github.com')).toBe(true);
    expect(isNoReplyEmail('a@users.noreply.github.com')).toBe(true);
    expect(isNoReplyEmail('a@gmail.com')).toBe(false);
    expect(
      isPrivateEmailRefusal(
        'remote: error: GH007: Your push would publish a private email address.',
      ),
    ).toBe(true);
    expect(isPrivateEmailRefusal('remote: error: GH006: Protected branch update failed')).toBe(
      false,
    );
    expect(isPrivateEmailRefusal(null)).toBe(false);
  });
});
