import { describe, expect, it } from 'vitest';
import { deepLinkFromArgv, parseDeepLink } from '../../src/deep-link';

const ID = '01JB7Q3V6M8K2T9RZ4XN5C1HPD';

describe('deep links', () => {
  it('opens notes and the capture window', () => {
    expect(parseDeepLink(`penmoss://note/${ID}`)).toEqual({ kind: 'path', path: `/notes/${ID}` });
    expect(parseDeepLink(`penmoss://note/${ID.toLowerCase()}/`)).toEqual({
      kind: 'path',
      path: `/notes/${ID}`,
    });
    expect(parseDeepLink('penmoss://capture')).toEqual({ kind: 'capture' });
  });

  it('ignores anything else', () => {
    for (const link of [
      'penmoss://note/../../settings',
      'penmoss://note/not-an-id',
      `penmoss://note/${ID}/extra`,
      `https://app.penmoss.app/notes/${ID}`,
      'penmoss://settings/devices',
      'penmoss://note/%E0',
      // Android's sign-in callback (the Mac app owns the scheme too): its code never reaches a
      // page (re-review of PR #100, N-c).
      'penmoss://auth/callback?code=x&state=y',
      'not a url',
    ]) {
      expect(parseDeepLink(link)).toBeNull();
    }
  });

  it('finds the link among command-line arguments', () => {
    expect(deepLinkFromArgv(['/app', '--flag', `penmoss://note/${ID}`])).toBe(
      `penmoss://note/${ID}`,
    );
    expect(deepLinkFromArgv(['/app'])).toBeNull();
  });
});
