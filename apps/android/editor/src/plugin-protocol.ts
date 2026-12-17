/**
 * The plugin page's own messages (PEN-296 T4, P6): `plugin.html`, a page of the APK in a
 * WebView of its own, apart from the note's editor page, on the same `penmossNative` listener
 * and origin. It syncs its item with the app through the editor's messages (`open`, `update`,
 * `remote`, `flush`, `close`, `compact`, comments, `theme`), so the app's NoteEditorController
 * drives it as it drives a note; these messages are what only a plugin's item needs.
 *
 * - The app says which plugin shows the item (`plugin`): a notebook plugin's files come with
 *   it, as the engine page read them (base64, unread by Kotlin); a shipped one's are the page's.
 * - The page makes each frame's runner page and CSP and hands them to the app (`frame`), which
 *   serves them at the runner's origin once registered (`frameReady`). Only this page, the main
 *   frame of the app's origin, can register one; a frame's opaque origin never gets the bridge.
 * - What a frame asks of the app (`ui`): a toast, a note, a web link, the Comments sheet.
 * - Whether the viewer shows (`shown`), and the kind's panels, which the app lists in its
 *   sheet; `panel` shows one under the viewer.
 *
 * Version 1 grows by adding messages (A300). `apps/android/contract/plugin-v1.json` holds an
 * example of every message; this file's tests and the Kotlin `PluginProtocol` tests check it.
 */
import { isRecord, isString } from './guards';
import { NOTE_ID } from './protocol';

const PLUGIN_VERSION = 1;

/** Where Android serves the runner: intercepted by the app, never the network. */
export const RUNNER_ORIGIN = 'https://penmoss-frame.invalid';

/** A frame's id in its runner URL: the nonce the page made. */
const FRAME_ID = /^[A-Za-z0-9_-]{16,64}$/;

/** A plugin's id, as its manifest names it (`@penmoss/plugins`' rule, loosely). */
const PLUGIN_ID = /^[a-z0-9][a-z0-9.-]{0,99}$/;

/** A kind: `<plugin id>/<kind id>`. */
const KIND = /^[a-z0-9][a-z0-9.-]{0,99}\/[a-z0-9][a-z0-9-]{0,63}$/;

/** A host a grant may name (`@penmoss/plugin-runner`'s rule). */
const HOST = /^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,63}(:\d{1,5})?$|^localhost(:\d{1,5})?$/;

/** The most files, and bytes as base64, a notebook plugin's bundle may bring (20 MB). */
const MAX_FILES = 2000;
const MAX_BUNDLE_CHARS = 28 * 1024 * 1024;

export type FrameUiAction =
  | { readonly action: 'toast'; readonly text: string; readonly tone: 'done' | 'error' }
  | { readonly action: 'openNote'; readonly id: string }
  /** A link to open, once asked; a block editor's names its plugin, for the question. */
  | { readonly action: 'openLink'; readonly url: string; readonly pluginId?: string }
  /** Opens Comments to write a thread; `placed`: on the lines or element it has taken already. */
  | { readonly action: 'compose'; readonly placed?: true }
  | { readonly action: 'reveal'; readonly thread: string }
  /** Page posted to the active Page Chat thread (PEN-342 T4). */
  | { readonly action: 'chatSent'; readonly thread: string }
  /** Page wants to send to Page Chat, but no session is connected yet: open Chat pre-filled. */
  | { readonly action: 'openChat'; readonly draft: string };

export interface BlockPluginEntry {
  readonly pluginId: string;
  readonly files: readonly (readonly [string, string])[] | null;
  /** Its settings on this phone (API 2, A1810), each by id; none for a plugin without any. */
  readonly settings?: Readonly<Record<string, string | boolean>>;
}

/** One thing a page asks (PEN-297 T7), as the prompt and Page Permissions… list it. */
interface PageAccessEntry {
  /** The permission, or `host:<name>` for a site. */
  readonly id: string;
  readonly label: string;
  /** A site the page named (its words, not Penmoss's). */
  readonly host: boolean;
  readonly on: boolean;
}

/** A page's grant on this phone as Kotlin keeps it: `@penmoss/plugins`' PageGrant, as JSON. */
const MAX_GRANT_CHARS = 8000;
/** A data call's id, and its method. */
const DATA_METHOD = /^(bases\.query|notes\.search|notes\.read|tags\.list)$/;

interface PanelEntry {
  readonly id: string;
  readonly title: string;
}

export type ToPlugin =
  /**
   * Which plugin shows the item, sent only while it is on here; a notebook plugin's files. An
   * on plugin is allowed what its manifest asks (a grant that asks more pauses it, A1810).
   */
  | {
      readonly v: 1;
      readonly type: 'plugin';
      readonly noteId: string;
      readonly kind: string;
      readonly pluginId: string;
      /** A notebook plugin's files, each path with its bytes as base64; null for a shipped one. */
      readonly files: readonly (readonly [string, string])[] | null;
    }
  /** The app serves the frame now: its iframe may load. */
  | { readonly v: 1; readonly type: 'frameReady'; readonly id: string }
  /**
   * The plugins with blocks or a service frame that are on here (PEN-296 T10; API 2, PEN-367),
   * for the note's editor page: a notebook plugin's files as the engine page read them, null for
   * a shipped one's (the APK's), and each one's settings; and the notebook's time zone, in which
   * a plugin is told today.
   */
  | {
      readonly v: 1;
      readonly type: 'blockPlugins';
      readonly plugins: readonly BlockPluginEntry[];
      readonly timeZone?: string;
    }
  /** Show one of the kind's panels under the viewer, or none. */
  | {
      readonly v: 1;
      readonly type: 'panel';
      readonly noteId: string;
      readonly panel: string | null;
    }
  /** How the viewer shows the item, of its kind's views (PEN-297 T6: Pages' Preview, Source). */
  | {
      readonly v: 1;
      readonly type: 'view';
      readonly noteId: string;
      readonly view: string;
    }
  /**
   * A page's grant on this phone (PEN-297 T7), sent before `plugin`: what it was answered, as
   * JSON the page reads, or null when it never was.
   */
  | {
      readonly v: 1;
      readonly type: 'pageGrant';
      readonly noteId: string;
      readonly grant: string | null;
    }
  /** The prompt's answer: Allow or Don't Allow. */
  | {
      readonly v: 1;
      readonly type: 'accessAnswer';
      readonly noteId: string;
      readonly allow: boolean;
    }
  /** Page Permissions… opens: the page answers with what it asks (`pagePermissions`). */
  | { readonly v: 1; readonly type: 'pagePermissions'; readonly noteId: string }
  /** Page Permissions…' Save: the ids left on. */
  | {
      readonly v: 1;
      readonly type: 'setPagePermissions';
      readonly noteId: string;
      readonly on: readonly string[];
    }
  /** A data call's answer, from the engine page: its result as JSON, or why there is none. */
  | {
      readonly v: 1;
      readonly type: 'dataReply';
      readonly id: number;
      readonly result: string | null;
      readonly error: string | null;
    }
  /** The notebook's notes changed: a base a page watches is queried again. */
  | { readonly v: 1; readonly type: 'dataChanged' }
  /** Page Data… opened or closed (PEN-342 T5). */
  | { readonly v: 1; readonly type: 'pageData'; readonly noteId: string; readonly watch: boolean }
  /** Page Data… deleted one KV key. */
  | {
      readonly v: 1;
      readonly type: 'deletePageDataKey';
      readonly noteId: string;
      readonly key: string;
      readonly shared: boolean;
    }
  /** Page Data… deleted one collection record. */
  | {
      readonly v: 1;
      readonly type: 'deletePageDataRecord';
      readonly noteId: string;
      readonly collection: string;
      readonly id: string;
    }
  /** Page Data… confirmed Clear Data. */
  | { readonly v: 1; readonly type: 'clearPageData'; readonly noteId: string }
  /**
   * A plugin's layout of a base's view (PEN-376): the base's screen shows it in this page, the
   * plugin's frame given the view's rows (`state`, core's `LayoutState`); a notebook plugin's
   * files, null for a shipped one's.
   */
  | {
      readonly v: 1;
      readonly type: 'baseView';
      readonly noteId: string;
      readonly pluginId: string;
      readonly layout: string;
      readonly files: readonly (readonly [string, string])[] | null;
      readonly state: Readonly<Record<string, unknown>>;
    }
  /** The view's rows or settings changed: the frame is told. */
  | {
      readonly v: 1;
      readonly type: 'baseViewState';
      readonly noteId: string;
      readonly state: Readonly<Record<string, unknown>>;
    };

export type FromPlugin =
  /** A frame's runner page and CSP, for the app to serve at `RUNNER_ORIGIN/frame?n=<id>`. */
  | {
      readonly v: 1;
      readonly type: 'frame';
      readonly id: string;
      readonly csp: string;
      readonly html: string;
      /** The hosts the frame may reach (its CSP's), which the app lets through. */
      readonly network: readonly string[];
    }
  /** What a frame asked of the app. */
  | ({ readonly v: 1; readonly type: 'ui'; readonly noteId: string } & FrameUiAction)
  /** The viewer shows, or couldn't; the kind's panels, for the app's sheet. */
  | {
      readonly v: 1;
      readonly type: 'shown';
      readonly noteId: string;
      readonly state: 'shown' | 'failed';
      readonly why: string | null;
      readonly panels: readonly PanelEntry[];
    }
  /** A page asks for what it was never answered (PEN-297 T7): the app asks, Allow or Don't. */
  | {
      readonly v: 1;
      readonly type: 'askAccess';
      readonly noteId: string;
      readonly title: string;
      readonly items: readonly PageAccessEntry[];
    }
  /** What the page asks, each on or off here, for Page Permissions…. */
  | {
      readonly v: 1;
      readonly type: 'pagePermissions';
      readonly noteId: string;
      readonly items: readonly PageAccessEntry[];
    }
  /** The page's new grant on this phone, for the app to keep. */
  | {
      readonly v: 1;
      readonly type: 'savePageGrant';
      readonly noteId: string;
      readonly grant: string;
    }
  /** A page's data call, which it was allowed: the app asks the engine page (`pageData`). */
  | {
      readonly v: 1;
      readonly type: 'data';
      readonly id: number;
      readonly method: string;
      readonly params: string;
    }
  /** Live Page Data snapshot for Page Data… on Android (PEN-342 T5). */
  | {
      readonly v: 1;
      readonly type: 'pageData';
      readonly noteId: string;
      readonly snapshot: string;
      readonly bytes: number;
    }
  /** A base layout's frame writes its own options' keys of the view (PEN-376); null clears one. */
  | {
      readonly v: 1;
      readonly type: 'baseViewSettings';
      readonly noteId: string;
      readonly settings: Readonly<Record<string, unknown>>;
    };

const isNoteId = (value: unknown): value is string => isString(value) && NOTE_ID.test(value);
/** A base layout's type, as a manifest names it (`map`). */
const LAYOUT = /^[a-z][a-z0-9-]{0,39}$/;
/** Core's `LayoutState`, as far as this page reads it: a view and its rows. */
const isLayoutState = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isRecord(value) && isRecord(value['view']) && Array.isArray(value['rows']);
const strings = (value: unknown, max: number, each: (text: string) => boolean): string[] | null =>
  Array.isArray(value) && value.length <= max && value.every((item) => isString(item) && each(item))
    ? (value as string[])
    : null;

/** A plugin's settings as the app sends them: undefined for none, null when malformed. */
function settingsOf(raw: unknown): Readonly<Record<string, string | boolean>> | undefined | null {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) return null;
  const entries = Object.entries(raw);
  if (entries.length > 50) return null;
  const out: Record<string, string | boolean> = {};
  for (const [key, value] of entries) {
    if (key.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)) return null;
    if (typeof value === 'boolean' || (isString(value) && value.length <= 200)) out[key] = value;
    else return null;
  }
  return out;
}

function filesOf(value: unknown): (readonly [string, string])[] | null {
  if (!Array.isArray(value) || value.length > MAX_FILES) return null;
  let size = 0;
  const out: (readonly [string, string])[] = [];
  for (const entry of value as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [path, data] = entry as unknown[];
    if (!isString(path) || path.length > 500 || !isString(data)) return null;
    size += data.length;
    if (size > MAX_BUNDLE_CHARS) return null;
    out.push([path, data]);
  }
  return out;
}

function parse(raw: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  return isRecord(value) && value['v'] === PLUGIN_VERSION ? value : null;
}

/** Reads a plugin message from the app; null for anything else (an editor message, say). */
export function parseToPlugin(raw: string): ToPlugin | null {
  const value = parse(raw);
  if (!value) return null;
  switch (value['type']) {
    case 'plugin': {
      const { noteId, kind, pluginId } = value;
      if (!isNoteId(noteId) || !isString(kind) || !KIND.test(kind)) return null;
      if (!isString(pluginId) || !PLUGIN_ID.test(pluginId) || !kind.startsWith(`${pluginId}/`))
        return null;
      const files = value['files'] === null ? null : filesOf(value['files']);
      if (files === null && value['files'] !== null) return null;
      return {
        v: 1,
        type: 'plugin',
        noteId,
        kind,
        pluginId,
        files,
      };
    }
    case 'blockPlugins': {
      const raw = value['plugins'];
      if (!Array.isArray(raw) || raw.length > 50) return null;
      const plugins: BlockPluginEntry[] = [];
      let size = 0;
      for (const entry of raw as unknown[]) {
        if (!isRecord(entry)) return null;
        const { pluginId } = entry;
        if (!isString(pluginId) || !PLUGIN_ID.test(pluginId)) return null;
        const files = entry['files'] === null ? null : filesOf(entry['files']);
        if (files === null && entry['files'] !== null) return null;
        size += (files ?? []).reduce((sum, [, data]) => sum + data.length, 0);
        if (size > MAX_BUNDLE_CHARS) return null;
        const settings = settingsOf(entry['settings']);
        if (settings === null) return null;
        plugins.push({ pluginId, files, ...(settings ? { settings } : {}) });
      }
      const timeZone = value['timeZone'];
      if (timeZone !== undefined && (!isString(timeZone) || timeZone.length > 64)) return null;
      return { v: 1, type: 'blockPlugins', plugins, ...(timeZone ? { timeZone } : {}) };
    }
    case 'frameReady':
      return isString(value['id']) && FRAME_ID.test(value['id'])
        ? { v: 1, type: 'frameReady', id: value['id'] }
        : null;
    case 'panel': {
      const { noteId, panel } = value;
      if (!isNoteId(noteId)) return null;
      if (panel !== null && !(isString(panel) && /^[a-z0-9][a-z0-9-]{0,63}$/.test(panel)))
        return null;
      return { v: 1, type: 'panel', noteId, panel };
    }
    case 'view': {
      const { noteId, view } = value;
      if (!isNoteId(noteId) || !(isString(view) && /^[a-z][a-z0-9-]{0,19}$/.test(view)))
        return null;
      return { v: 1, type: 'view', noteId, view };
    }
    case 'baseView': {
      const { noteId, pluginId, layout, state } = value;
      if (!isNoteId(noteId) || !isString(pluginId) || !PLUGIN_ID.test(pluginId)) return null;
      if (!isString(layout) || !LAYOUT.test(layout) || !isLayoutState(state)) return null;
      const files = value['files'] === null ? null : filesOf(value['files']);
      if (files === null && value['files'] !== null) return null;
      return { v: 1, type: 'baseView', noteId, pluginId, layout, files, state };
    }
    case 'baseViewState': {
      const { noteId, state } = value;
      return isNoteId(noteId) && isLayoutState(state)
        ? { v: 1, type: 'baseViewState', noteId, state }
        : null;
    }
    case 'pageGrant': {
      const { noteId, grant } = value;
      if (!isNoteId(noteId)) return null;
      if (grant !== null && !(isString(grant) && grant.length <= MAX_GRANT_CHARS)) return null;
      return { v: 1, type: 'pageGrant', noteId, grant };
    }
    case 'accessAnswer': {
      const { noteId, allow } = value;
      return isNoteId(noteId) && typeof allow === 'boolean'
        ? { v: 1, type: 'accessAnswer', noteId, allow }
        : null;
    }
    case 'pagePermissions':
      return isNoteId(value['noteId'])
        ? { v: 1, type: 'pagePermissions', noteId: value['noteId'] }
        : null;
    case 'setPagePermissions': {
      const { noteId } = value;
      const on = strings(value['on'], 40, (id) => id.length <= 300);
      return isNoteId(noteId) && on ? { v: 1, type: 'setPagePermissions', noteId, on } : null;
    }
    case 'dataReply': {
      const { id, result, error } = value;
      if (typeof id !== 'number' || !Number.isSafeInteger(id)) return null;
      if (result !== null && !isString(result)) return null;
      if (error !== null && !(isString(error) && error.length <= 500)) return null;
      return { v: 1, type: 'dataReply', id, result, error };
    }
    case 'dataChanged':
      return { v: 1, type: 'dataChanged' };
    case 'pageData':
      return isNoteId(value['noteId']) && typeof value['watch'] === 'boolean'
        ? { v: 1, type: 'pageData', noteId: value['noteId'], watch: value['watch'] }
        : null;
    case 'deletePageDataKey':
      return isNoteId(value['noteId']) &&
        isString(value['key']) &&
        value['key'].length > 0 &&
        value['key'].length <= 200 &&
        typeof value['shared'] === 'boolean'
        ? {
            v: 1,
            type: 'deletePageDataKey',
            noteId: value['noteId'],
            key: value['key'],
            shared: value['shared'],
          }
        : null;
    case 'deletePageDataRecord':
      return isNoteId(value['noteId']) &&
        isString(value['collection']) &&
        value['collection'].length > 0 &&
        value['collection'].length <= 64 &&
        isString(value['id']) &&
        value['id'].length > 0 &&
        value['id'].length <= 64
        ? {
            v: 1,
            type: 'deletePageDataRecord',
            noteId: value['noteId'],
            collection: value['collection'],
            id: value['id'],
          }
        : null;
    case 'clearPageData':
      return isNoteId(value['noteId'])
        ? { v: 1, type: 'clearPageData', noteId: value['noteId'] }
        : null;
    default:
      return null;
  }
}

function entriesOf(value: unknown): PageAccessEntry[] | null {
  if (!Array.isArray(value) || value.length > 40) return null;
  const out: PageAccessEntry[] = [];
  for (const each of value as unknown[]) {
    if (!isRecord(each)) return null;
    const { id, label, host, on } = each;
    if (!isString(id) || !isString(label) || typeof host !== 'boolean' || typeof on !== 'boolean')
      return null;
    out.push({ id, label, host, on });
  }
  return out;
}

/** Reads a plugin message the page sends (the contract tests' side of it). */
export function parseFromPlugin(raw: string): FromPlugin | null {
  const value = parse(raw);
  if (!value) return null;
  switch (value['type']) {
    case 'frame': {
      const { id, csp, html } = value;
      if (!isString(id) || !FRAME_ID.test(id) || !isString(csp) || !isString(html)) return null;
      const network = strings(value['network'], 50, (h) => HOST.test(h));
      return network ? { v: 1, type: 'frame', id, csp, html, network } : null;
    }
    case 'ui': {
      const { noteId, action } = value;
      if (!isNoteId(noteId)) return null;
      switch (action) {
        case 'toast': {
          const { text, tone } = value;
          if (!isString(text) || text.length > 200 || (tone !== 'done' && tone !== 'error'))
            return null;
          return { v: 1, type: 'ui', noteId, action, text, tone };
        }
        case 'openNote':
          return isNoteId(value['id'])
            ? { v: 1, type: 'ui', noteId, action, id: value['id'] }
            : null;
        case 'openLink': {
          const { url, pluginId } = value;
          if (!isString(url) || !/^https?:\/\//i.test(url) || url.length > 4000) return null;
          if (pluginId === undefined) return { v: 1, type: 'ui', noteId, action, url };
          return isString(pluginId) && PLUGIN_ID.test(pluginId)
            ? { v: 1, type: 'ui', noteId, action, url, pluginId }
            : null;
        }
        case 'compose': {
          const { placed } = value;
          if (placed === undefined) return { v: 1, type: 'ui', noteId, action };
          return placed === true ? { v: 1, type: 'ui', noteId, action, placed } : null;
        }
        case 'reveal':
          return isString(value['thread']) && value['thread'].length <= 80
            ? { v: 1, type: 'ui', noteId, action, thread: value['thread'] }
            : null;
        case 'chatSent':
          return isString(value['thread']) && value['thread'].length <= 80
            ? { v: 1, type: 'ui', noteId, action, thread: value['thread'] }
            : null;
        case 'openChat':
          return isString(value['draft']) && value['draft'].length <= 4000
            ? { v: 1, type: 'ui', noteId, action, draft: value['draft'] }
            : null;
        default:
          return null;
      }
    }
    case 'shown': {
      const { noteId, state, why, panels } = value;
      if (!isNoteId(noteId) || (state !== 'shown' && state !== 'failed')) return null;
      if (why !== null && !(isString(why) && why.length <= 500)) return null;
      if (!Array.isArray(panels) || panels.length > 20) return null;
      const list: PanelEntry[] = [];
      for (const each of panels as unknown[]) {
        if (!isRecord(each) || !isString(each['id']) || !isString(each['title'])) return null;
        list.push({ id: each['id'], title: each['title'] });
      }
      return { v: 1, type: 'shown', noteId, state, why, panels: list };
    }
    case 'askAccess': {
      const { noteId, title } = value;
      const items = entriesOf(value['items']);
      return isNoteId(noteId) && isString(title) && items
        ? { v: 1, type: 'askAccess', noteId, title, items }
        : null;
    }
    case 'pagePermissions': {
      const { noteId } = value;
      const items = entriesOf(value['items']);
      return isNoteId(noteId) && items ? { v: 1, type: 'pagePermissions', noteId, items } : null;
    }
    case 'savePageGrant': {
      const { noteId, grant } = value;
      return isNoteId(noteId) && isString(grant) && grant.length <= MAX_GRANT_CHARS
        ? { v: 1, type: 'savePageGrant', noteId, grant }
        : null;
    }
    case 'data': {
      const { id, method, params } = value;
      return typeof id === 'number' &&
        Number.isSafeInteger(id) &&
        isString(method) &&
        DATA_METHOD.test(method) &&
        isString(params) &&
        params.length <= 2000
        ? { v: 1, type: 'data', id, method, params }
        : null;
    }
    case 'baseViewSettings': {
      const { noteId, settings } = value;
      return isNoteId(noteId) && isRecord(settings) && Object.keys(settings).length <= 50
        ? { v: 1, type: 'baseViewSettings', noteId, settings }
        : null;
    }
    case 'pageData': {
      const { noteId, snapshot, bytes } = value;
      return isNoteId(noteId) &&
        isString(snapshot) &&
        typeof bytes === 'number' &&
        Number.isSafeInteger(bytes) &&
        bytes >= 0
        ? { v: 1, type: 'pageData', noteId, snapshot, bytes }
        : null;
    }
    default:
      return null;
  }
}

export const encodePlugin = (message: ToPlugin | FromPlugin): string => JSON.stringify(message);
