/**
 * A page's calls for the notebook's data (PEN-297 T7): `bases.query` and `bases.watch`,
 * `notes.search` and `notes.read`, `tags.list`. Each answers only when the page asks for it in
 * page.json and was allowed on this device, else rejects `not_allowed` (NotAllowed in the page)
 * naming what to allow. The platform answers from what this device holds ([PageData]); the
 * shapes here are the same on the Mac, the web and Android.
 */
import { FrameError, type Handler } from '@penmoss/plugin-runner/host';
import { PAGE_PERMISSION_LABELS, type PageAsks, type PagePermission } from './page-access';

/** A base's view as a page sees it. */
export interface PageBase {
  readonly id: string;
  readonly name: string;
  readonly view: { readonly id: string; readonly name: string; readonly type: string };
  readonly columns: readonly { readonly id: string; readonly name: string }[];
  readonly rows: readonly {
    readonly id: string;
    readonly title: string;
    readonly values: Readonly<Record<string, unknown>>;
  }[];
  readonly total: number;
}

/** A note search's hit. */
export interface PageNoteHit {
  readonly id: string;
  readonly title: string;
  readonly excerpt: string;
}

/** A note as a page reads it: its Markdown, frontmatter and all. */
interface PageNote {
  readonly id: string;
  readonly title: string;
  readonly tags: readonly string[];
  readonly markdown: string;
}

interface PageTag {
  readonly tag: string;
  readonly count: number;
}

/** What a platform answers a page's data calls from. */
export interface PageData {
  queryBase(id: string, view: string | undefined): Promise<PageBase>;
  searchNotes(query: string, limit: number): Promise<readonly PageNoteHit[]>;
  readNote(id: string): Promise<PageNote>;
  listTags(): Promise<readonly PageTag[]>;
  /** Calls `listener` when the notebook's notes change. */
  onChange(listener: () => void): () => void;
}

/** A base's query (core's `queryJson`, with each row's title) as a page sees it. */
export function pageBaseOf(json: {
  readonly base: { readonly id: string; readonly title: string };
  readonly view: { readonly id: string; readonly name: string; readonly type: string };
  readonly columns: readonly { readonly id: string; readonly label: string }[];
  readonly rows: readonly {
    readonly id: string;
    readonly title?: string;
    readonly values: Readonly<Record<string, unknown>>;
  }[];
  readonly total: number;
}): PageBase {
  return {
    id: json.base.id,
    name: json.base.title,
    view: { id: json.view.id, name: json.view.name, type: json.view.type },
    columns: json.columns.map((column) => ({ id: column.id, name: column.label })),
    rows: json.rows.map((row) => ({ id: row.id, title: row.title ?? '', values: row.values })),
    total: json.total,
  };
}

/** The most a search answers. */
const MAX_HITS = 50;
/** How long after the notes change a watched base is queried again. */
export const WATCH_DELAY_MS = 300;
/** The most bases one page watches at once. */
const MAX_WATCHES = 8;

function text(value: unknown, name: string, max = 200): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new FrameError('bad_request', `${name} must be text`);
  }
  return value;
}

/**
 * The data calls for one page frame. `allowed` is what it may reach now; `emit` sends the page
 * an event (`bases.watched`). `dispose` ends its watches.
 */
export function pageDataHandlers(options: {
  readonly data: PageData | null;
  readonly allowed: () => PageAsks;
  readonly emit: (event: string, data: unknown) => void;
}): { readonly handlers: Record<string, Handler>; readonly dispose: () => void } {
  const { data } = options;
  const need = (permission: PagePermission): PageData => {
    if (!options.allowed().permissions.includes(permission)) {
      throw new FrameError(
        'not_allowed',
        `This page needs ${PAGE_PERMISSION_LABELS[permission]}: add "${permission}" to page.json's permissions, then Allow it.`,
      );
    }
    if (!data) throw new FrameError('failed', 'The notebook’s data isn’t here.');
    return data;
  };
  const watches = new Map<number, { base: string; view: string | undefined }>();
  let nextWatch = 1;
  let stop: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const requery = () => {
    timer = null;
    for (const [watch, { base, view }] of watches) {
      // A grant taken away (Page Permissions…) ends the watch with what it says.
      if (!options.allowed().permissions.includes('bases')) return;
      data?.queryBase(base, view).then(
        (result) => {
          if (watches.has(watch)) options.emit('bases.watched', { watch, result });
        },
        () => undefined,
      );
    }
  };
  const handlers: Record<string, Handler> = {
    'bases.query': (params) => {
      const p = (params ?? {}) as { base?: unknown; view?: unknown };
      return need('bases').queryBase(
        text(p.base, 'base'),
        p.view === undefined ? undefined : text(p.view, 'view'),
      );
    },
    'bases.watch': async (params) => {
      const p = (params ?? {}) as { base?: unknown; view?: unknown };
      const source = need('bases');
      const base = text(p.base, 'base');
      const view = p.view === undefined ? undefined : text(p.view, 'view');
      if (watches.size >= MAX_WATCHES) {
        throw new FrameError('bad_request', `A page watches at most ${MAX_WATCHES} bases`);
      }
      const result = await source.queryBase(base, view);
      const watch = nextWatch++;
      watches.set(watch, { base, view });
      stop ??= source.onChange(() => {
        if (timer === null) timer = setTimeout(requery, WATCH_DELAY_MS);
      });
      return { watch, result };
    },
    'bases.unwatch': (params) => {
      watches.delete(Number((params as { watch?: unknown } | null)?.watch));
      return null;
    },
    'notes.search': (params) => {
      const p = (params ?? {}) as { query?: unknown; limit?: unknown };
      const limit =
        typeof p.limit === 'number' && p.limit >= 1 ? Math.min(MAX_HITS, Math.floor(p.limit)) : 20;
      return need('notes').searchNotes(text(p.query, 'query'), limit);
    },
    'notes.read': (params) =>
      need('notes').readNote(text((params as { id?: unknown } | null)?.id, 'id', 64)),
    'tags.list': () => need('tags').listTags(),
  };
  return {
    handlers,
    dispose: () => {
      watches.clear();
      if (timer !== null) clearTimeout(timer);
      stop?.();
      stop = null;
    },
  };
}
