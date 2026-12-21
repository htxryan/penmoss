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
import { createProtocolParser } from './bridge-schema/codec';
import { FROM_PLUGIN_PROTOCOL, TO_PLUGIN_PROTOCOL } from './bridge-schema/plugin';

/** Where Android serves the runner: intercepted by the app, never the network. */
export const RUNNER_ORIGIN = 'https://penmoss-frame.invalid';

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

/** Reads a plugin message from the app; null for anything else (an editor message, say). */
export const parseToPlugin: (raw: string) => ToPlugin | null =
  createProtocolParser<ToPlugin>(TO_PLUGIN_PROTOCOL);

/** Reads a plugin message the page sends (the contract tests' side of it). */
export const parseFromPlugin: (raw: string) => FromPlugin | null =
  createProtocolParser<FromPlugin>(FROM_PLUGIN_PROTOCOL);

export const encodePlugin = (message: ToPlugin | FromPlugin): string => JSON.stringify(message);
