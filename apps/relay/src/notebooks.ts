/**
 * The Notebooks page (PEN-194, R2): the notebooks this relay serves, and the owner's ways to
 * change them. Add Notebook… is the app's own Add Notebook flow, unchanged (A1701): its page runs
 * `NotebookSteps` from apps/web, built into `app-dist/notebooks/add/flow.js` at deploy, over a
 * bridge whose calls come here (`/notebooks/add/call`) and are answered by `AddBridge` in the Mac
 * bridge's shapes.
 * Remove… asks first, and pushes the notebook's unpushed edits before it goes. Replace Token…
 * takes a new token. A token shows only its last four characters. Only the owner, signed in,
 * reaches any of it.
 */
import { toBase64 } from '@penmoss/core/base64';
import { appJson, appRefusal } from './answers';
import type { Answer } from './notebook-list';
import type { AppSummary } from './app';
import {
  buttonForm,
  escape,
  group,
  linkButton,
  page,
  para,
  problem as problemBox,
  row,
  type PageOptions,
} from './pages';
import { callIsOwn, formIsOwn, type Session } from './session';

/** A served notebook as the page shows it: nothing secret. */
export interface NotebookRow {
  readonly name: string;
  /** Its `notebook.json`'s id, once synced. */
  readonly id: string | null;
  /** Its place's key (`placeKey`), naming it in the page's forms. */
  readonly key: string;
  readonly repository: string;
  readonly branch: string;
  /** '' or `dir/`. */
  readonly root: string;
  readonly access: 'app' | 'token';
  /** A token's last four characters. */
  readonly tokenEnd: string | null;
  /** When it last synced (ms), or null for not yet. */
  readonly syncedAt: number | null;
  /** What went wrong with its last sync or push, in a sentence. */
  readonly problem: string | null;
  /** Its own plugins are on for Claude through the relay (PEN-296 T5). */
  readonly plugins: boolean;
}

export interface NotebooksStore {
  /** The repositories of the notebooks served, for claude.ai's consent page. */
  repositories(): Promise<readonly string[]>;
  notebooks(): Promise<readonly NotebookRow[]>;
  /** The relay's GitHub App, or null before setup. */
  summary(): Promise<AppSummary | null>;
  /** Where the App is installed on more repositories, or null without an App. */
  installUrl(): Promise<string | null>;
  /** One of Add Notebook's bridge calls (A1701), by name: its answer, or null. */
  addCall(name: string, args: readonly unknown[]): Promise<unknown>;
  remove(key: string): Promise<Answer<{ readonly name: string }>>;
  replaceToken(key: string, token: string): Promise<Answer<{ readonly name: string }>>;
  /** Its own plugins' names, or null before its first sync (PEN-296 T5). */
  ownPlugins(key: string): Promise<readonly string[] | null>;
  /** Turns its own plugins on or off for Claude. */
  setPlugins(key: string, on: boolean): Promise<Answer<{ readonly name: string }>>;
}

/** Copies the connector's address (the page's one script, allowed by its hash). */
const COPY_SCRIPT =
  "document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){b.textContent='Copied';setTimeout(function(){b.textContent='Copy'},1500)})})})";
let copyHash: Promise<string> | null = null;
const scriptHash = () =>
  (copyHash ??= crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(COPY_SCRIPT))
    .then((digest) => `'sha256-${toBase64(new Uint8Array(digest))}'`));

const where = (each: Pick<NotebookRow, 'repository' | 'branch' | 'root'>) =>
  [escape(each.repository), escape(each.branch), ...(each.root ? [escape(each.root)] : [])].join(
    ' · ',
  );

/** “Synced 12 seconds ago”, from the time the page is made. */
export function syncedAgo(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  const say = (n: number, unit: string) => `Synced ${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (seconds < 60) return say(seconds, 'second');
  if (seconds < 3600) return say(Math.round(seconds / 60), 'minute');
  if (seconds < 86_400) return say(Math.round(seconds / 3600), 'hour');
  return say(Math.round(seconds / 86_400), 'day');
}

const signedIn = (session: Session) =>
  `Signed in as ${escape(session.login)} · ${buttonForm('/sign-out', 'Sign Out', { csrf: session.csrf }, { className: 'relay-link' })}`;

const ownPage = (
  session: Session,
  status: number,
  title: string,
  body: string,
  options: PageOptions = {},
) => page(status, title, body, { aside: signedIn(session), ...options });

const keyLink = (path: string, key: string) => `${path}?n=${encodeURIComponent(key)}`;

async function listPage(
  url: URL,
  session: Session,
  store: NotebooksStore,
  now: number,
): Promise<Response> {
  const listed = await store.notebooks();
  const rows = listed.length
    ? listed.map((each) => {
        const reached =
          each.access === 'app' ? 'GitHub App' : `Token ending ${escape(each.tokenEnd ?? '')}`;
        const state = each.problem
          ? `<span class="relay-state bad">${escape(each.problem)}</span>`
          : `<span class="relay-state">${each.syncedAt ? syncedAgo(each.syncedAt, now) : 'Not synced yet'}</span>`;
        const controls =
          (each.access === 'token'
            ? linkButton(keyLink('/notebooks/token', each.key), 'Replace Token…')
            : '') +
          linkButton(keyLink('/notebooks/plugins', each.key), 'Plugins…') +
          linkButton(keyLink('/notebooks/remove', each.key), 'Remove…');
        return row(each.name, `${where(each)} · ${reached}`, controls, 'div', state);
      })
    : [row('No Notebooks Yet', 'Add a notebook, and Claude can use it once you connect.')];
  const address = `${url.origin}/mcp`;
  const added = url.searchParams.get('added');
  return ownPage(
    session,
    200,
    'Notebooks',
    (added
      ? `<div role="status" class="toast-stack"><p class="toast"><span class="toast-text">Added ${escape(added)}. Claude can use it now.</span></p></div>`
      : '') +
      para(
        'Claude reaches these notebooks through this relay. In Claude, add a custom connector with the address below.',
      ) +
      group([
        row(
          'Connector Address',
          `<code>${escape(address)}</code>`,
          `<button type="button" class="btn" data-copy="${escape(address)}">Copy</button>`,
        ),
      ]) +
      group(rows) +
      `<div>${linkButton('/notebooks/add', 'Add Notebook…', true)}</div>` +
      `<script>${COPY_SCRIPT}</script>`,
    { scriptHash: await scriptHash() },
  );
}

const cancel = () => linkButton('/notebooks', 'Cancel');

/** Add Notebook… (A1701): the app's flow, mounted by its script, with the form token. */
async function addPage(session: Session, store: NotebooksStore): Promise<Response> {
  if (!(await store.summary())) {
    return ownPage(
      session,
      409,
      'This Relay Isn’t Set Up',
      para('It has no GitHub App yet.') + linkButton('/setup', 'Set Up This Relay', true),
    );
  }
  const start = JSON.stringify({ csrf: session.csrf, login: session.login }).replace(
    /</g,
    '\\u003c',
  );
  return page(
    200,
    'Add Notebook',
    `<main class="first-run" data-testid="add-notebook" data-flow="add" id="relay-add-root"><p class="fr-status" role="status">Opening Add Notebook…</p></main><script type="application/json" id="relay-add">${start}</script><script src="/notebooks/add/flow.js"></script>`,
    { app: true },
  );
}

/** One of the page's bridge calls: `{ name, args }` in, `{ ok: true, value }` out (A1747). */
async function addCall(
  request: Request,
  session: Session,
  store: NotebooksStore,
): Promise<Response> {
  if (!callIsOwn(request, session)) {
    return appRefusal(403, 'not_own', 'Open Add Notebook again and try once more.');
  }
  const body = (await request.json().catch(() => null)) as {
    name?: unknown;
    args?: unknown;
  } | null;
  if (typeof body?.name !== 'string' || !Array.isArray(body.args)) {
    return appRefusal(400, 'invalid_request', 'That call isn’t one Add Notebook makes.');
  }
  return appJson(200, { ok: true, value: await store.addCall(body.name, body.args) });
}

async function named(store: NotebooksStore, key: string | null): Promise<NotebookRow | null> {
  if (!key) return null;
  return (await store.notebooks()).find((each) => each.key === key) ?? null;
}

const missing = (session: Session) =>
  ownPage(
    session,
    404,
    'No Such Notebook',
    para('It may have been removed already.') + linkButton('/notebooks', 'Notebooks'),
  );

function removePage(
  session: Session,
  notebook: NotebookRow,
  status = 200,
  trouble: string | null = null,
): Response {
  return ownPage(
    session,
    status,
    `Remove “${notebook.name}”?`,
    (trouble ? problemBox(`“${notebook.name}” Wasn’t Removed`, escape(trouble)) : '') +
      para(
        `Its notes stay in <code>${escape(notebook.repository)}</code>. Claude no longer reaches them through this relay, and the relay’s copy is deleted. Edits Claude made that aren’t pushed yet are pushed first.`,
      ) +
      `<form method="post" action="${escape(keyLink('/notebooks/remove', notebook.key))}" class="relay-actions"><input type="hidden" name="csrf" value="${escape(session.csrf)}"><button type="submit" class="btn danger-fill">Remove Notebook</button>${cancel()}</form>`,
  );
}

function tokenPage(
  session: Session,
  notebook: NotebookRow,
  status = 200,
  trouble: string | null = null,
): Response {
  return ownPage(
    session,
    status,
    `Replace Token for “${notebook.name}”`,
    (trouble ? problemBox('This Token Wasn’t Saved', escape(trouble)) : '') +
      para(
        `The relay reaches <code>${escape(notebook.repository)}</code> with a token ending ${escape(notebook.tokenEnd ?? '')}. A new one needs Contents: Read and Write on this repository.`,
      ) +
      `<form method="post" action="${escape(keyLink('/notebooks/token', notebook.key))}" class="relay-form"><input type="hidden" name="csrf" value="${escape(session.csrf)}">` +
      group([
        row(
          'New Token',
          'Only its last four characters are shown again.',
          '<input class="input" type="password" name="token" autocomplete="off" required>',
        ),
      ]) +
      `<div class="relay-actions"><button type="submit" class="btn primary">Save Token</button>${cancel()}</div></form>`,
  );
}

/** Plugins… (PEN-296 T5): a notebook's own plugins, on or off for Claude through the relay. */
async function pluginsPage(
  session: Session,
  store: NotebooksStore,
  notebook: NotebookRow,
): Promise<Response> {
  const names = await store.ownPlugins(notebook.key);
  const listed =
    names === null
      ? row('Not Synced Yet', 'Its plugins show once the relay has synced it.')
      : names.length === 0
        ? row('No Plugins of Its Own', 'It has none in <code>.penmoss/plugins/</code>.')
        : names.map((name) => row(escape(name), notebook.plugins ? 'On' : 'Off'));
  const on = notebook.plugins;
  return ownPage(
    session,
    200,
    `Plugins in “${notebook.name}”`,
    para(
      'Pages and Excalidraw come with Penmoss and are always on. Turn on the notebook’s own plugins, and Claude gets their tools and blocks too. Their tools run sealed off on the relay, and their blocks are drawn in Cloudflare’s browser, where they reach nothing but their own files.',
    ) +
      group(Array.isArray(listed) ? listed : [listed]) +
      `<form method="post" action="${escape(keyLink('/notebooks/plugins', notebook.key))}" class="relay-actions"><input type="hidden" name="csrf" value="${escape(session.csrf)}"><input type="hidden" name="on" value="${on ? 'no' : 'yes'}"><button type="submit" class="btn ${on ? '' : 'primary'}" data-testid="relay-plugins-switch">${on ? 'Turn Off Its Plugins' : 'Turn On Its Plugins'}</button>${linkButton('/notebooks', 'Done')}</form>`,
  );
}

const text = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

async function addFlowAsset(request: Request, assets?: Fetcher): Promise<Response> {
  if (!assets) return new Response('Add Notebook script is not built.', { status: 503 });
  const asset = await assets.fetch(
    new Request(new URL('/notebooks/add/flow.js', request.url), { method: 'GET' }),
  );
  if (!asset.ok) return asset;
  return new Response(asset.body, {
    status: 200,
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

type NotebooksContext = {
  readonly request: Request;
  readonly url: URL;
  readonly session: Session;
  readonly store: NotebooksStore;
  readonly now: number;
  readonly assets?: Fetcher | undefined;
};

const NOTEBOOK_GET_ROUTES: Readonly<
  Record<string, (ctx: NotebooksContext) => Promise<Response> | Response>
> = {
  '/notebooks': ({ url, session, store, now }) => listPage(url, session, store, now),
  '/notebooks/add': ({ session, store }) => addPage(session, store),
  '/notebooks/add/flow.js': ({ request, assets }) => addFlowAsset(request, assets),
};

const NOTEBOOK_SCOPED_GET: Readonly<
  Record<
    string,
    (session: Session, store: NotebooksStore, notebook: NotebookRow) => Promise<Response> | Response
  >
> = {
  '/notebooks/remove': (session, _store, notebook) => removePage(session, notebook),
  '/notebooks/plugins': (session, store, notebook) => pluginsPage(session, store, notebook),
  '/notebooks/token': (session, _store, notebook) =>
    notebook.access === 'token' ? tokenPage(session, notebook) : missing(session),
};

const doneRedirect = () => new Response(null, { status: 303, headers: { location: '/notebooks' } });

const NOTEBOOK_SCOPED_POST: Readonly<
  Record<
    string,
    (
      session: Session,
      store: NotebooksStore,
      notebook: NotebookRow,
      form: FormData,
    ) => Promise<Response>
  >
> = {
  '/notebooks/plugins': async (session, store, notebook, form) => {
    const set = await store.setPlugins(notebook.key, text(form, 'on') === 'yes');
    if ('problem' in set) return pluginsPage(session, store, notebook);
    return new Response(null, {
      status: 303,
      headers: { location: keyLink('/notebooks/plugins', notebook.key) },
    });
  },
  '/notebooks/remove': async (session, store, notebook) => {
    const removed = await store.remove(notebook.key);
    return 'problem' in removed
      ? removePage(session, notebook, 409, removed.problem)
      : doneRedirect();
  },
  '/notebooks/token': async (session, store, notebook, form) => {
    const replaced = await store.replaceToken(notebook.key, text(form, 'token').trim());
    return 'problem' in replaced
      ? tokenPage(session, notebook, 400, replaced.problem)
      : doneRedirect();
  },
};

/** The Notebooks page and its forms, for the signed-in owner; null for a path it doesn't serve. */
export async function notebooksRoute(
  request: Request,
  session: Session,
  store: NotebooksStore,
  now: number,
  assets?: Fetcher,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === '/notebooks/add/call' && request.method === 'POST') {
    return addCall(request, session, store);
  }
  if (request.method === 'GET') {
    const exact = NOTEBOOK_GET_ROUTES[path];
    if (exact) return exact({ request, url, session, store, now, assets });
    const scoped = NOTEBOOK_SCOPED_GET[path];
    if (!scoped) return null;
    const notebook = await named(store, url.searchParams.get('n'));
    return notebook ? scoped(session, store, notebook) : missing(session);
  }
  if (request.method !== 'POST') return null;
  const scopedPost = NOTEBOOK_SCOPED_POST[path];
  if (!scopedPost) return null;
  const form = await request.formData();
  if (!formIsOwn(request, form, session)) {
    return ownPage(
      session,
      403,
      'This Form Isn’t From This Page',
      para('Open the page again and try once more.') + linkButton('/notebooks', 'Notebooks'),
    );
  }
  const notebook = await named(store, url.searchParams.get('n'));
  return notebook ? scopedPost(session, store, notebook, form) : missing(session);
}
