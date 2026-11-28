/**
 * Git for the app in a browser (PEN-198), in workerd: an engine whose every git call goes to the
 * relay's `/app/git/<notebook>` as the owner, signed in, which runs it on GitHub (faked) with the
 * notebook's token. It opens, edits, pushes and pulls with a Mac on the same notebook; no answer
 * carries a token; a call without the session, from another page, or for a notebook the relay
 * doesn't serve is refused.
 */
import { readTitle } from '@penmoss/model/note';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GitNotebookEngine,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
  OpTransport,
  decodeWire,
  encodeWire,
  type OpAnswer,
} from '@penmoss/git-notebook';
import { fakeGitHub } from '../../../../packages/git-notebook/test/support/fake-github';
import { testNotebook, titles } from '../../../../packages/git-notebook/test/support/notebooks';
import { call, keepTestApp, keepTestNotebooks, signInToPages } from './support';

const TOKEN = 'github_pat_quanta0042';
const PLACE = { repository: 'quanta/scratch', branch: 'dev', root: 'penmoss/', token: TOKEN };
const KEY = encodeURIComponent('quanta/scratch#dev:penmoss/');

let nb: ReturnType<typeof testNotebook>;
let github: ReturnType<typeof fakeGitHub>;

beforeEach(async () => {
  nb = testNotebook({ dir: 'penmoss', branch: 'dev' });
  github = fakeGitHub(nb.remote, { repository: 'quanta/scratch', token: TOKEN });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.origin === 'https://github.test' && url.pathname === '/login/oauth/access_token') {
      return Response.json({ access_token: 'ghu_fake', token_type: 'bearer', scope: '' });
    }
    if (url.origin === 'https://api.github.test' && url.pathname === '/user') {
      return Response.json({ login: 'htxryan', id: 77, name: 'Ryan Henderson' });
    }
    if (url.origin === 'https://api.github.test') return github.fetch(input, init);
    return real(input, init);
  });
  await keepTestApp();
  await keepTestNotebooks([PLACE]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The owner's session cookie and its call token, as the app's page holds them. */
async function signedIn(): Promise<{ cookie: string; csrf: string }> {
  const back = await signInToPages();
  const cookie = back.headers
    .getSetCookie()
    .find((each) => each.startsWith('penmoss_relay_session='))!
    .split(';')[0]!;
  const id = cookie.split('=')[1]!;
  const stored = JSON.parse((await env.OAUTH_KV.get(`session:${id}`))!) as { csrf: string };
  return { cookie, csrf: stored.csrf };
}

/** The page's side: each call to the relay, as the browser's bridge makes it. */
function relayTransport(session: { cookie: string; csrf: string }, bodies: string[]) {
  return new OpTransport(async (op, args) => {
    const response = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: {
        cookie: session.cookie,
        'x-penmoss-csrf': session.csrf,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/octet-stream',
      },
      body: encodeWire({ op, args }),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    bodies.push(new TextDecoder().decode(bytes));
    return decodeWire(bytes) as OpAnswer;
  }, 'penmoss/');
}

describe('git through the relay', () => {
  it('opens, edits, pushes and pulls a notebook a Mac also writes', async () => {
    const mac = await nb.open('Mac', { create: true });
    const fromMac = mac.ops.createNote({ title: 'From the Mac', markdown: 'typed there' });
    for (let i = 0; i < 30; i++) mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` });
    await mac.engine.sync();

    const bodies: string[] = [];
    const session = await signedIn();
    const browser = await GitNotebookEngine.open({
      transport: relayTransport(session, bodies),
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Chrome on Windows' },
      clock: nb.clock,
      newId: nb.newId,
    });
    await browser.sync();
    const ops = new NotebookOps(browser, nb.clock, nb.newId);
    expect(readTitle(ops.requireNote(fromMac))).toBe('From the Mac');
    // The first read was one tarball, on the relay.
    expect(github.calls.filter((each) => each.includes('/tarball/'))).toHaveLength(1);
    expect(github.calls.length).toBeLessThan(20);

    nb.tick();
    ops.createNote({ title: 'From the browser', markdown: 'typed here' });
    await browser.sync();
    await mac.engine.sync();
    expect(titles(mac)).toContain('From the browser');

    nb.tick();
    mac.ops.createNote({ title: 'Back on the Mac', markdown: 'later' });
    await mac.engine.sync();
    await browser.sync();
    expect(titles({ engine: browser } as unknown as Parameters<typeof titles>[0])).toContain(
      'Back on the Mac',
    );

    // The browser's commit is by the owner, with its writer named.
    const head = nb.remote.branches.get('dev')!;
    const authors = new Set<string>();
    for (let id: string | undefined = head; id; id = nb.remote.commits.get(id)?.parents[0]) {
      const commit = nb.remote.commits.get(id)!;
      if (commit.message.includes('Chrome on Windows')) authors.add(commit.author.email);
    }
    expect([...authors]).toEqual(['77+htxryan@users.noreply.github.com']);
    // No answer ever carried a token.
    for (const body of bodies) {
      expect(body).not.toContain(TOKEN);
      expect(body).not.toContain('ghu_fake');
    }
  });

  it('refuses a call without the session, from another page, or for a notebook not served', async () => {
    const session = await signedIn();
    const body = encodeWire({ op: 'fetch', args: [] });
    const post = (path: string, headers: Record<string, string>) =>
      call(path, { method: 'POST', headers, body });
    const own = {
      cookie: session.cookie,
      'x-penmoss-csrf': session.csrf,
      'sec-fetch-site': 'same-origin',
    };

    const signedOut = await post(`/app/git/${KEY}`, { 'sec-fetch-site': 'same-origin' });
    expect(signedOut.status).toBe(401);
    expect(decodeWire(new Uint8Array(await signedOut.arrayBuffer()))).toMatchObject({
      ok: false,
      error: { code: 'signed_out' },
    });
    const elsewhere = await post(`/app/git/${KEY}`, { ...own, 'sec-fetch-site': 'cross-site' });
    expect(elsewhere.status).toBe(403);
    const noToken = await post(`/app/git/${KEY}`, { ...own, 'x-penmoss-csrf': 'x'.repeat(48) });
    expect(noToken.status).toBe(403);
    const other = await post(`/app/git/${encodeURIComponent('ryan/elsewhere#main:')}`, own);
    expect(other.status).toBe(404);
    const unknown = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: own,
      body: encodeWire({ op: 'constructor', args: [] }),
    });
    expect(unknown.status).toBe(400);
    expect(github.calls).toEqual([]);

    // A refusal from GitHub comes back as git's own error, with a 200.
    const missing = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: own,
      body: encodeWire({ op: 'list', args: ['f'.repeat(40)] }),
    });
    expect(missing.status).toBe(200);
    expect(decodeWire(new Uint8Array(await missing.arrayBuffer()))).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});
