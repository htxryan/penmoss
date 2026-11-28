/**
 * The owner's session on the relay's own pages (PEN-193, R9): signed in with the relay's GitHub
 * App (no scopes), kept in the KV namespace, and named by an HttpOnly, Secure, SameSite=Lax
 * cookie. Each session has a form token: every form carries it, and a post without it, or from
 * another origin, is refused.
 */

const SESSION_COOKIE = 'penmoss_relay_session';
const SESSION_TTL_S = 12 * 60 * 60;

export interface Session {
  readonly id: string;
  readonly login: string;
  /** The form token. */
  readonly csrf: string;
  /**
   * How the app in a browser keeps it (PEN-202, A1712): `kept` on the owner's own computer (30
   * days, renewed each visit), `shared` on someone else's (5 minutes without the page); null
   * until the page asks, and for the relay's own pages.
   */
  readonly mode?: SessionMode | null;
}

export type SessionMode = 'kept' | 'shared';

/** How long a session lasts without a visit: kept, shared, and a shared tab just closed. */
const SESSION_LIFETIME_S = { kept: 30 * 24 * 60 * 60, shared: 5 * 60, away: 60 } as const;

export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

const ID = /^[0-9a-f]{48}$/;

export function cookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return null;
}

/** A cookie the relay sets: HttpOnly, Secure, SameSite=Lax, always. */
export const setCookie = (name: string, value: string, path: string, maxAge: number) =>
  `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=${path}; Max-Age=${maxAge}`;

export async function startSession(kv: KVNamespace, login: string): Promise<Session> {
  const session = { id: randomId(), login, csrf: randomId() };
  await kv.put(`session:${session.id}`, JSON.stringify({ login, csrf: session.csrf }), {
    expirationTtl: SESSION_TTL_S,
  });
  return session;
}

export const sessionCookie = (session: Session) =>
  setCookie(SESSION_COOKIE, session.id, '/', SESSION_TTL_S);

export const clearSessionCookie = () => setCookie(SESSION_COOKIE, '', '/', 0);

export async function readSession(kv: KVNamespace, request: Request): Promise<Session | null> {
  const id = cookie(request, SESSION_COOKIE);
  if (!id || !ID.test(id)) return null;
  const stored = await kv.get(`session:${id}`);
  if (!stored) return null;
  const { login, csrf, mode } = JSON.parse(stored) as {
    login: string;
    csrf: string;
    mode?: SessionMode;
  };
  return { id, login, csrf, mode: mode ?? null };
}

/**
 * Keeps the session as the app in a browser asked (A1712), for its lifetime from now: `away`
 * when a shared computer's tab went. Returns its cookie: a kept one lasts as long, a shared one
 * only while the browser is open.
 */
export async function keepSession(
  kv: KVNamespace,
  session: Session,
  mode: SessionMode,
  away = false,
): Promise<string> {
  const ttl = SESSION_LIFETIME_S[mode === 'shared' && away ? 'away' : mode];
  await kv.put(
    `session:${session.id}`,
    JSON.stringify({ login: session.login, csrf: session.csrf, mode }),
    { expirationTtl: ttl },
  );
  return mode === 'kept'
    ? setCookie(SESSION_COOKIE, session.id, '/', ttl)
    : `${SESSION_COOKIE}=${session.id}; HttpOnly; Secure; SameSite=Lax; Path=/`;
}

export async function endSession(kv: KVNamespace, session: Session): Promise<void> {
  await kv.delete(`session:${session.id}`);
}

/**
 * Whether a posted form is this session's own: from the relay's origin, with its token. The
 * pages' `no-referrer` policy makes a browser send `Origin: null` on their own forms, so
 * `Sec-Fetch-Site` decides when the browser sends it, and an origin only when it names one.
 */
export function formIsOwn(request: Request, form: FormData, session: Session): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== 'null' && origin !== new URL(request.url).origin) return false;
  const token = form.get('csrf');
  return (
    typeof token === 'string' && token.length === session.csrf.length && token === session.csrf
  );
}

/**
 * Whether a call from the Add Notebook page's script is this session's own: from the relay's
 * origin (the browser says so), with the session's form token in its header.
 */
export function callIsOwn(request: Request, session: Session): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== 'null' && origin !== new URL(request.url).origin) return false;
  const token = request.headers.get('x-penmoss-csrf');
  return token !== null && token.length === session.csrf.length && token === session.csrf;
}
