/**
 * The app in a browser against the relay in workerd (PEN-198, PEN-199): GitHub faked over a
 * notebook's in-memory remote, the owner signed in, and the bridge's calls as the page makes them.
 */
import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import {
  OpTransport,
  decodeWire,
  encodeWire,
  type OpAnswer,
  type WriterRecord,
  type WriterSecrets,
} from '@penmoss/git-notebook';
import { fakeGitHub } from '../../../../packages/git-notebook/test/support/fake-github';
import type { testNotebook } from '../../../../packages/git-notebook/test/support/notebooks';
import { call, keepTestApp, keepTestNotebooks, signInToPages } from './support';

export const TOKEN = 'github_pat_quanta0042';
const PLACE = {
  repository: 'quanta/scratch',
  branch: 'dev',
  root: 'penmoss/',
  token: TOKEN,
};
export const NOTEBOOK_KEY = 'quanta/scratch#dev:penmoss/';
const KEY = encodeURIComponent(NOTEBOOK_KEY);

/**
 * GitHub's sign-in, faked: the owner signs in as htxryan; `api` answers the rest of GitHub's API
 * (a notebook's fake), else the call goes through.
 */
export function fakeSignIn(api?: typeof fetch): void {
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
    if (api && url.origin === 'https://api.github.test') return api(input, init);
    return real(input, init);
  });
}

/** GitHub, faked over `nb`'s remote, with the owner's sign-in; the relay serving that notebook. */
export async function relayOver(
  nb: ReturnType<typeof testNotebook>,
): Promise<ReturnType<typeof fakeGitHub>> {
  const github = fakeGitHub(nb.remote, { repository: 'quanta/scratch', token: TOKEN });
  fakeSignIn((input, init) => github.fetch(input, init));
  await keepTestApp();
  await keepTestNotebooks([PLACE]);
  // Each test's GitHub is a new fake: the transports kept from the last one would ask it for
  // trees it never served.
  await runInDurableObject(env.NOTEBOOK.get(env.NOTEBOOK.idFromName('notebook')), (instance) => {
    (instance as unknown as { browserGit: unknown }).browserGit = null;
  });
  return github;
}

export interface PageSession {
  readonly id: string;
  readonly cookie: string;
  readonly csrf: string;
}

/** The owner's session cookie and its call token, as the app's page holds them. */
export async function signedIn(): Promise<PageSession> {
  const back = await signInToPages();
  const cookie = back.headers
    .getSetCookie()
    .find((each) => each.startsWith('penmoss_relay_session='))!
    .split(';')[0]!;
  const id = cookie.split('=')[1]!;
  const stored = JSON.parse((await env.OAUTH_KV.get(`session:${id}`))!) as { csrf: string };
  return { id, cookie, csrf: stored.csrf };
}

export const ownHeaders = (session: PageSession) => ({
  cookie: session.cookie,
  'x-penmoss-csrf': session.csrf,
  'sec-fetch-site': 'same-origin',
});

/** The page's transport: each call to the relay, as the browser's bridge makes it. */
export function relayTransport(session: PageSession, bodies: string[] = []): OpTransport {
  return new OpTransport(async (op, args) => {
    const response = await call(`/app/git/${KEY}`, {
      method: 'POST',
      headers: { ...ownHeaders(session), 'content-type': 'application/octet-stream' },
      body: encodeWire({ op, args }),
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    bodies.push(new TextDecoder().decode(bytes));
    return decodeWire(bytes) as OpAnswer;
  }, PLACE.root);
}

/** The page's writer secrets, kept by the relay: a kept browser's (by its id) or a session's. */
export function relaySecrets(session: PageSession, browser: string | null = null): WriterSecrets {
  const ask = async (request: Record<string, unknown>): Promise<unknown> => {
    const response = await call('/app/writer', {
      method: 'POST',
      headers: { ...ownHeaders(session), 'content-type': 'application/json' },
      body: JSON.stringify({ notebook: NOTEBOOK_KEY, browser, call: request }),
    });
    const answer = await response.json<{ ok: boolean; value?: unknown }>();
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    return answer.value ?? null;
  };
  return {
    get: async () => (await ask({ action: 'get' })) as string | null,
    set: async (secret) => {
      await ask({ action: 'set', secret });
    },
    resume: async () => (await ask({ action: 'resume' })) as WriterRecord | null,
    keep: async (record) => {
      await ask({ action: 'keep', record });
    },
  };
}
