/**
 * Page frames (PEN-296 T3, P5): a viewer with the contentFrames permission asks for a frame that
 * runs its item's own files (`frames.page`), and gets the runner URL to put in an iframe of its
 * own. The page is started by the app, not by the viewer: it says hello to the app's window with
 * its own token, which the viewer never sees, so the viewer can't take the page's port. A page
 * is sealed unless its page.json asks for the notebook's data or sites and this device allowed
 * them (PEN-297 T7): the first time it asks for something, the platform asks you.
 */
import { readItemFiles, readItemText } from '@penmoss/model/item';
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import type { FrameHost } from '@penmoss/plugin-runner/host';
import type { FrameTheme } from '@penmoss/plugin-runner/protocol';
import type * as Y from '@y/y';
import {
  allowedOf,
  NO_ASKS,
  PAGE_PERMISSION_LABELS,
  pageAsks,
  unanswered,
  type PageAsks,
  type PageGrant,
} from '../page-access';
import { pageDataHandlers, type PageData } from '../page-data';
import { storageHandlers, uiHandlers, watchPageData, type UiActions } from './item-api';

/** Whether the page's Chat tab has a connected agent session (PEN-342 T4). */
export interface PageChatStatus {
  readonly connected: boolean;
  readonly targetLabel?: string;
}

/** Page Chat actions exposed when the page has the `"chat"` permission (PEN-342 T4). */
interface PageChatActions {
  readonly status: () => PageChatStatus;
  readonly send: (message: string) => Promise<{ readonly sent: boolean }>;
}

/**
 * What a page may reach on this device (PEN-297 T7): its grant here, the prompt for what it asks
 * that was never answered (the platform keeps the answer, so `grant` gives it after), and the
 * notebook's data as this device holds it.
 */
export interface PageAccess {
  readonly grant: () => PageGrant | undefined;
  readonly ask: (asks: PageAsks) => Promise<void>;
  readonly data: PageData | null;
  readonly chat?: PageChatActions | undefined;
}

const MAX_CHAT_MESSAGE = 4000;
const CHAT_RATE_MS = 3000;

/** A page's entry when its page.json names none. */
const DEFAULT_ENTRY = 'index.html';
/** The page frames one viewer keeps; an older one's port closes. */
const MAX_PAGE_FRAMES = 4;

interface PageSettings {
  readonly entry?: unknown;
  readonly runtime?: unknown;
  readonly tailwind?: unknown;
}

function pageSettings(doc: Y.Doc): PageSettings {
  const text = readItemText(doc, 'page.json');
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** The entry page.json names, else index.html, else App.tsx / App.jsx (PEN-342 T3). */
function entryOf(doc: Y.Doc): string {
  const settings = pageSettings(doc);
  if (typeof settings.entry === 'string' && readItemText(doc, settings.entry) !== null) {
    return settings.entry;
  }
  if (readItemText(doc, DEFAULT_ENTRY) !== null) return DEFAULT_ENTRY;
  if (readItemText(doc, 'App.tsx') !== null) return 'App.tsx';
  if (readItemText(doc, 'App.jsx') !== null) return 'App.jsx';
  return DEFAULT_ENTRY;
}

/** Whether a page needs the offline React/JSX/Tailwind Artifact Runtime (PEN-342 T3). */
function pageRuntimeConfig(
  doc: Y.Doc,
  entry: string,
): { readonly needsRuntime: boolean; readonly tailwind: boolean } {
  const settings = pageSettings(doc);
  const isJsxEntry = /\.(?:jsx|tsx)$/i.test(entry);
  const hasJsxFile = readItemFiles(doc).some(
    (f) => f.kind === 'text' && /\.(?:jsx|tsx|ts)$/i.test(f.path),
  );
  const entryHtml = /\.html?$/i.test(entry) ? (readItemText(doc, entry) ?? '') : '';
  const hasBabelScript = /<script\b[^>]*\btype\s*=\s*["']text\/babel["']/i.test(entryHtml);
  const wantsReact = isJsxEntry || settings.runtime === 'react' || hasJsxFile || hasBabelScript;
  const wantsTailwind =
    settings.tailwind === true ||
    (settings.tailwind !== false && (isJsxEntry || settings.runtime === 'react' || hasBabelScript));
  return { needsRuntime: wantsReact || wantsTailwind, tailwind: wantsTailwind };
}

/** Where a page was scrolled, to open its next frame there (a reload keeps its place). */
function scrollOf(params: unknown): { scroll?: { x: number; y: number } } {
  const at = (params as { scroll?: { x?: unknown; y?: unknown } } | null)?.scroll;
  const x = at?.x;
  const y = at?.y;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x + y)) return {};
  return { scroll: { x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)) } };
}

/** A runner URL and its token, signed by the platform for a frame; null where frames can't run. */
export type FrameSigner = (request: {
  readonly kind: 'plugin' | 'page';
  readonly network: readonly string[];
  readonly frames: boolean;
  /** A shipped plugin's folder on the app's origin, its files loaded by URL (P11). */
  readonly assets?: string;
}) => Promise<{ readonly url: string; readonly token: string } | null>;

/** What a platform gives its frames: its host, its signer, its theme and attachments' bytes. */
export interface FramePlatform {
  readonly host: () => FrameHost;
  readonly sign: FrameSigner;
  readonly theme: () => FrameTheme;
  /** An attachment's bytes (`attachments/<sha256>.<ext>`), or null when this device lacks it. */
  readonly attachment: (ref: string) => Promise<Uint8Array | null>;
  /** Keeps bytes as an attachment, `attachments/<sha256>.<ext>`; absent where it can't. */
  readonly store?: (bytes: Uint8Array, ext: string) => Promise<string>;
}

/** The page's files as the runner takes them: text as UTF-8, attachments' bytes. */
async function pageFiles(platform: FramePlatform, doc: Y.Doc): Promise<[string, Uint8Array][]> {
  const encoder = new TextEncoder();
  const files: [string, Uint8Array][] = [];
  for (const file of readItemFiles(doc)) {
    if (file.kind === 'text') {
      files.push([file.path, encoder.encode(file.text)]);
    } else {
      const bytes = await platform.attachment(file.attachment);
      if (bytes) files.push([file.path, bytes]);
    }
  }
  return files;
}

/** An element the page picked, as the viewer gets it to comment on. */
interface Picked {
  readonly selector: string;
  readonly text: string;
  /** Its opening tag as the page has it, to find it in the source. */
  readonly tag: string;
}

function pickedOf(value: unknown): Picked | null {
  if (!value || typeof value !== 'object') return null;
  const { selector, text, tag } = value as Record<string, unknown>;
  if (typeof selector !== 'string' || typeof text !== 'string' || typeof tag !== 'string') {
    return null;
  }
  return { selector: selector.slice(0, 500), text: text.slice(0, 200), tag: tag.slice(0, 500) };
}

/**
 * The `frames.page` call for a viewer, and `dispose`, which ends every page frame it made. Each
 * page's problems (errors, refused requests) reach the viewer as `page.problem` events.
 */
export function pageFrames(options: {
  readonly platform: FramePlatform;
  readonly doc: Y.Doc;
  readonly item: { readonly id: string; readonly kind: string; readonly title: string };
  readonly allowed: boolean;
  readonly viewer: () => StartedFrame | null;
  readonly access?: PageAccess | undefined;
  /** Where a link clicked in the page goes: Open Link? first (A1820). */
  readonly ui?: UiActions | undefined;
  /** Offline Artifact Runtime URL (`.../plugins/pages/runtime/`) for React/JSX/Tailwind pages. */
  readonly runtimeAssets?: string | undefined;
}): { readonly handlers: Record<string, Handler>; readonly dispose: () => void } {
  // The newest few: a viewer that reloads its page makes a new frame each time.
  const made: (() => void)[] = [];
  const { access } = options;
  // One prompt at a time: a viewer reloading while it shows waits for the same answer.
  let asking: Promise<void> | null = null;
  const allowedNow = (): PageAsks =>
    access ? allowedOf(pageAsks(options.doc), access.grant()) : NO_ASKS;
  // The page frame shown last, and a pick waiting for it (Comment on an Element, PEN-297 T8).
  let current: StartedFrame | null = null;
  let picking: ((picked: Picked | null) => void) | null = null;
  const handlers: Record<string, Handler> = {
    /** Comment on an Element: the page picks one; null when cancelled. */
    'frames.pick': () => {
      if (!current) throw new FrameError('failed', 'The page isn’t showing.');
      picking?.(null);
      current.emit('page.pick', {});
      // The element is in the page's entry: its file, for a thread on it.
      const file = entryOf(options.doc);
      return new Promise<(Picked & { file: string }) | null>((resolve) => {
        picking = (picked) => resolve(picked ? { ...picked, file } : null);
      });
    },
    'frames.unpick': () => {
      current?.emit('page.unpick', {});
      picking?.(null);
      picking = null;
      return null;
    },
    /** Shows a thread's element in the page, outlined for a moment. */
    'frames.outline': (params) => {
      const selector = (params as { selector?: unknown } | null)?.selector;
      if (typeof selector !== 'string' || selector.length > 500) {
        throw new FrameError('bad_request', 'selector must be text');
      }
      current?.emit('page.outline', { selector });
      return null;
    },
    /** Scrolls the active page frame to an in-page `#anchor` (PEN-351, PEN-353). */
    'frames.fragment': (params) => {
      const fragment = (params as { fragment?: unknown } | null)?.fragment;
      if (typeof fragment === 'string' && fragment.length <= 500) {
        current?.emit('fragment', fragment);
      }
      return null;
    },
    'frames.page': async (params) => {
      if (!options.allowed) {
        throw new FrameError('not_allowed', 'It needs Show Content of Its Own.');
      }
      const { platform } = options;
      if (access) {
        const asked = unanswered(pageAsks(options.doc), access.grant());
        if (asked) {
          asking ??= access.ask(asked).finally(() => {
            asking = null;
          });
          await asking;
        }
      }
      const network = allowedNow().network;
      const entry = entryOf(options.doc);
      const rt = pageRuntimeConfig(options.doc, entry);
      const runtime = rt.needsRuntime ? options.runtimeAssets : undefined;
      const signed = await platform.sign({
        kind: 'page',
        network,
        frames: false,
        ...(runtime ? { assets: runtime } : {}),
      });
      if (!signed) throw new FrameError('failed', 'Pages can’t open here.');
      let page: StartedFrame | null = null;
      const pageOrigin = {};
      const data = pageDataHandlers({
        data: access?.data ?? null,
        // What it may reach now, network aside (its CSP is fixed when it starts).
        allowed: allowedNow,
        emit: (event, payload) => page?.emit(event, payload),
      });
      const stopStorageWatch = watchPageData(options.doc, pageOrigin, (change) => {
        page?.emit('storage.changed', change);
      });
      let lastChatAt = 0;
      const needChat = (): PageChatActions => {
        if (!allowedNow().permissions.includes('chat')) {
          throw new FrameError(
            'not_allowed',
            `This page needs ${PAGE_PERMISSION_LABELS.chat}: add "chat" to page.json's permissions, then Allow it.`,
          );
        }
        if (!access?.chat) throw new FrameError('failed', 'Page Chat isn’t available here.');
        return access.chat;
      };
      const forget = platform.host().expect(signed.token, {
        start: {
          kind: 'page',
          entry,
          files: await pageFiles(platform, options.doc),
          theme: platform.theme(),
          context: { item: options.item },
          ...(runtime ? { runtime, tailwind: rt.tailwind } : {}),
          ...scrollOf(params),
          ...(typeof (params as { fragment?: unknown } | null)?.fragment === 'string'
            ? { fragment: (params as { fragment: string }).fragment }
            : {}),
        },
        onStarted: (frame) => {
          page = frame;
          current = frame;
          // A pick on the page this one replaced ends unanswered.
          picking?.(null);
          picking = null;
        },
        handlers: {
          ...storageHandlers(options.doc, pageOrigin),
          // A link clicked in the page: the runner sends it here, as from a viewer (PEN-332).
          ...(options.ui ? { 'ui.openLink': uiHandlers(options.ui)['ui.openLink']! } : {}),
          ...data.handlers,
          'chat.status': () => needChat().status(),
          'chat.send': (chatParams) => {
            const chat = needChat();
            const raw = (chatParams as { message?: unknown } | null)?.message;
            if (typeof raw !== 'string') {
              throw new FrameError('bad_request', 'message must be text');
            }
            const message = raw.trim();
            if (message.length === 0 || message.length > MAX_CHAT_MESSAGE) {
              throw new FrameError(
                'bad_request',
                `message must be 1–${MAX_CHAT_MESSAGE} characters`,
              );
            }
            const now = Date.now();
            if (now - lastChatAt < CHAT_RATE_MS) {
              throw new FrameError(
                'bad_request',
                'Please wait a moment before sending another message.',
              );
            }
            lastChatAt = now;
            return chat.send(message);
          },
          'page.picked': (params) => {
            if (page !== current) return null;
            const answer = picking;
            picking = null;
            answer?.(pickedOf(params));
            return null;
          },
          'frame.problem': (problem) => {
            options.viewer()?.emit('page.problem', problem);
            return null;
          },
          'frame.scroll': (at) => {
            const scroll = scrollOf({ scroll: at }).scroll;
            if (scroll) options.viewer()?.emit('page.scroll', scroll);
            return null;
          },
        },
      });
      made.push(() => {
        stopStorageWatch();
        data.dispose();
        forget();
      });
      if (made.length > MAX_PAGE_FRAMES) made.shift()?.();
      // The sites its CSP lets through, for the viewer to say (none: sealed).
      return { url: signed.url, network };
    },
  };
  return {
    handlers,
    dispose: () => {
      for (const undo of made.splice(0)) undo();
    },
  };
}
