/**
 * The plugin page's host (PEN-296 T4, P6): a plugin's item on the phone, in a WebView of its
 * own apart from the note's editor page. It owns the item's Yjs document, built from the update
 * bytes the app stores, and hands each local change back as bytes, through the editor's own
 * messages, so the app's NoteEditorController syncs it as it syncs a note (A11: Kotlin never
 * reads Yjs). Its comment threads are listed and written for the Comments sheet by the editor's
 * `NoteComments`, whole-item only.
 *
 * The item shows in its plugin's viewer: a runner frame sandboxed to scripts, started with the
 * shared `@penmoss/plugins/frame` code every platform runs, so the API and its checks are the
 * web's and the Mac's. Each frame's runner page and CSP are made here and served by the app at
 * the runner's own origin once it has them; a frame never gets the app's bridge (its origin is
 * opaque), and only frames whose token this page made are started.
 */
import {
  filePath,
  MAX_ATTACHMENT_BYTES,
  sha256Hex,
  SNIFF_BYTES,
  sniffFileType,
} from '@penmoss/core/attachments';
import { FrameHost, type StartedFrame } from '@penmoss/plugin-runner/host';
import {
  answer as answerAccess,
  grantOfItems,
  MANIFEST_FILE,
  pageAccessItems,
  pageAsks,
  parseManifest,
  parsePageGrants,
  SHIPPED,
  type Manifest,
  type PageAsks,
  type PageData,
  type PageGrant,
  type PanelManifest,
} from '@penmoss/plugins';
import {
  FRAME_ALLOW,
  FRAME_SANDBOX,
  followTheme,
  frameTheme,
  startBaseViewFrame,
  startPluginFrame,
  type BaseViewState,
  type FramePlatform,
  type PageAccess,
} from '@penmoss/plugins/frame';
import { ulid } from '@penmoss/core/ids';
import { addComment, isNoteThread, markWaiting, readThreads } from '@penmoss/model/comments';
import {
  clearPageData,
  deletePageKv,
  deletePageRecord,
  pageDataStats,
  serializePageData,
} from '@penmoss/model/page-data';
import { readTitle } from '@penmoss/model/note';
import { frontmatterTags } from '@penmoss/model/tags';
import { createYjs14Replica, type Yjs14Replica } from '@penmoss/model/yjs14';
import { applyThemeTo, builtInTheme, COLOUR_TOKENS, parseTheme } from '@penmoss/ui/theme';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { NoteComments, PHONE_AUTHOR } from './comments';
import { changeDetails, noteDetails } from './note-details';
import {
  compact,
  EDIT_IDLE_MS,
  EDIT_MAX_WAIT_MS,
  FROM_APP,
  INFO_EVERY_MS,
  STORE_PICTURE_MS as STORE_FILE_MS,
} from './host-support';
import { parseToEditor } from './protocol';
import { notebookBundle, shippedAssets } from './plugin-bundle';
import { AndroidFrames } from './frame-signer';
import {
  parseToPlugin,
  type FromPlugin,
  type FrameUiAction,
  type ToPlugin,
} from './plugin-protocol';
import { BRIDGE_VERSION, type Compacted, type FromEditor, type ToEditor } from './protocol';

export interface PluginElements {
  /** Where the viewer's frame goes. */
  readonly viewer: HTMLElement;
  /** Where a panel's frame goes, under the viewer. */
  readonly panel: HTMLElement;
  /** What the page says when the plugin couldn't open. */
  readonly problem: HTMLElement;
}

const COLOURS = COLOUR_TOKENS.flatMap((token) => token.css);

/** How long a page's data call waits for the engine page's answer. */
const DATA_MS = 30_000;

interface OpenItem {
  readonly noteId: string;
  readonly replica: Yjs14Replica;
  readonly comments: NoteComments;
  readonly editable: boolean;
  readonly flush: () => void;
  readonly destroy: () => void;
}

interface Shown {
  readonly plugin: Manifest;
  /** A shipped plugin's folder in the APK (P11), or a notebook plugin's files. */
  readonly files: { readonly assets: string } | { readonly files: ReadonlyMap<string, Uint8Array> };
  readonly kind: string;
}

export class PluginHost {
  private current: OpenItem | null = null;
  private plugin: Extract<ToPlugin, { type: 'plugin' }> | null = null;
  private shown: Shown | null = null;
  private viewer: {
    readonly dispose: () => void;
    readonly showThread: (thread: string) => void;
  } | null = null;
  private panel: { readonly id: string; readonly dispose: () => void } | null = null;
  /** Files handed to the app to store, waiting for its answer, by path. */
  private readonly storing = new Map<string, ((ok: boolean) => void)[]>();
  /** The viewer's frame once started, and the view the app last asked for. */
  private viewerFrame: StartedFrame | null = null;
  private view: string | null = null;
  /** The open page's grant on this phone (PEN-297 T7), as the app keeps it. */
  private pageGrant: { readonly noteId: string; readonly grant: PageGrant | undefined } | null =
    null;
  /** The prompt waiting for its answer. */
  private asking: {
    readonly noteId: string;
    readonly asks: PageAsks;
    readonly done: () => void;
  } | null = null;
  /** Data calls waiting for the engine page, by id. */
  private readonly calls = new Map<
    number,
    { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }
  >();
  private nextCall = 1;
  private readonly changeListeners = new Set<() => void>();
  private watchingPageData: string | null = null;
  private pageDataUnsub: (() => void) | null = null;
  /** A plugin's layout of a base's view (PEN-376), when the page shows one instead of an item. */
  private baseView: {
    readonly noteId: string;
    state: Readonly<Record<string, unknown>>;
    changed: (() => void) | null;
    dispose: () => void;
  } | null = null;
  private readonly frames: AndroidFrames;
  private readonly host: FrameHost;
  private readonly platform: FramePlatform;

  constructor(
    private readonly elements: PluginElements,
    private readonly post: (message: FromEditor | FromPlugin) => void,
    private readonly window: Window,
    /** Bytes for the app, each right after the message they belong to (A304). */
    private readonly postBytes: (bytes: Uint8Array<ArrayBuffer>) => void = () => undefined,
  ) {
    this.host = new FrameHost(window);
    this.frames = new AndroidFrames((message) => this.post(message));
    const root = window.document.documentElement;
    followTheme(root, COLOURS, (theme) => this.host.broadcast('theme', theme));
    this.platform = {
      host: () => this.host,
      sign: this.frames.sign,
      theme: () => frameTheme(root, COLOURS),
      // A page's pictures and fonts, served by the app on this page's own origin.
      attachment: async (ref) => {
        const response = await fetch(`/${ref}`);
        return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
      },
      // A file a page's Source adds (PEN-297 T6): stored by the app, as a note's files are.
      store: (bytes, ext) => this.store(bytes, ext),
    };
  }

  start(): void {
    this.post({ v: BRIDGE_VERSION, type: 'ready' });
  }

  /** One raw message from the app: the plugin page's own, or one of the editor's. */
  receive(raw: string): void {
    const own = parseToPlugin(raw);
    if (own) {
      this.handlePlugin(own);
      return;
    }
    const message = parseToEditor(raw);
    if (!message) {
      this.fail(null, 'The app sent a message this page cannot read');
      return;
    }
    this.handle(message);
  }

  /** Sends the item's waiting edits now (the app is going to the background). */
  flush(): void {
    this.current?.flush();
  }

  private handlePlugin(message: ToPlugin): void {
    switch (message.type) {
      case 'plugin':
        this.plugin = message;
        void this.showWhenReady();
        return;
      case 'frameReady':
        this.frames.ready(message.id);
        return;
      case 'baseView':
        void this.showBaseView(message);
        return;
      case 'baseViewState':
        if (this.baseView?.noteId === message.noteId) {
          this.baseView.state = message.state;
          this.baseView.changed?.();
        }
        return;
      case 'panel':
        if (this.current?.noteId === message.noteId) void this.showPanel(message.panel);
        return;
      case 'view':
        if (this.current?.noteId === message.noteId) {
          this.view = message.view;
          this.viewerFrame?.emit('item.view', { view: message.view });
        }
        return;
      case 'pageGrant': {
        const grant = message.grant
          ? parsePageGrants(JSON.stringify({ page: safeJson(message.grant) }))['page']
          : undefined;
        this.pageGrant = { noteId: message.noteId, grant };
        return;
      }
      case 'accessAnswer': {
        const asking = this.asking;
        if (!asking || asking.noteId !== message.noteId) return;
        this.asking = null;
        this.keepGrant(
          message.noteId,
          answerAccess(this.grantOf(message.noteId), asking.asks, message.allow),
        );
        asking.done();
        return;
      }
      case 'pagePermissions': {
        const open = this.current;
        if (open?.noteId !== message.noteId) return;
        const items = pageAccessItems(pageAsks(open.replica.doc), this.grantOf(open.noteId));
        this.post({ v: 1, type: 'pagePermissions', noteId: open.noteId, items });
        return;
      }
      case 'setPagePermissions': {
        const open = this.current;
        if (open?.noteId !== message.noteId) return;
        this.keepGrant(open.noteId, grantOfItems(pageAsks(open.replica.doc), message.on));
        // Its CSP is set as it starts: the viewer opens the page again.
        this.viewerFrame?.emit('page.reload', {});
        return;
      }
      case 'dataReply': {
        const call = this.calls.get(message.id);
        if (!call) return;
        this.calls.delete(message.id);
        if (message.error !== null || message.result === null) {
          call.reject(new Error(message.error ?? 'This phone couldn’t answer'));
        } else call.resolve(safeJson(message.result));
        return;
      }
      case 'dataChanged':
        for (const listener of [...this.changeListeners]) listener();
        return;
      case 'pageData': {
        this.pageDataUnsub?.();
        this.pageDataUnsub = null;
        this.watchingPageData = message.watch ? message.noteId : null;
        const open = this.current;
        if (!message.watch || open?.noteId !== message.noteId) return;
        this.sendPageData(open);
        const onUpdate = () => {
          if (this.watchingPageData === open.noteId && this.current === open) {
            this.sendPageData(open);
          }
        };
        open.replica.doc.on('update', onUpdate);
        this.pageDataUnsub = () => open.replica.doc.off('update', onUpdate);
        return;
      }
      case 'deletePageDataKey': {
        const open = this.current;
        if (open?.noteId !== message.noteId) return;
        deletePageKv(open.replica.doc, message.key, { shared: message.shared });
        return;
      }
      case 'deletePageDataRecord': {
        const open = this.current;
        if (open?.noteId !== message.noteId) return;
        deletePageRecord(open.replica.doc, message.collection, message.id);
        return;
      }
      case 'clearPageData': {
        const open = this.current;
        if (open?.noteId !== message.noteId) return;
        clearPageData(open.replica.doc);
        return;
      }
    }
  }

  private sendPageData(open: OpenItem): void {
    const snapshot = serializePageData(open.replica.doc) ?? '';
    const stats = pageDataStats(open.replica.doc);
    this.post({ v: 1, type: 'pageData', noteId: open.noteId, snapshot, bytes: stats.bytes });
  }

  private grantOf(noteId: string): PageGrant | undefined {
    return this.pageGrant?.noteId === noteId ? this.pageGrant.grant : undefined;
  }

  /** Keeps a page's new grant here, and has the app keep it on this phone. */
  private keepGrant(noteId: string, grant: PageGrant): void {
    this.pageGrant = { noteId, grant };
    this.post({ v: 1, type: 'savePageGrant', noteId, grant: JSON.stringify(grant) });
  }

  /** A page's access on this phone (PEN-297 T7): the app's prompt, and the engine page's data. */
  private access(open: OpenItem): PageAccess {
    const noteId = open.noteId;
    const call = (method: string, params: Record<string, unknown>) =>
      new Promise<unknown>((resolve, reject) => {
        const id = this.nextCall++;
        const timer = setTimeout(() => {
          this.calls.delete(id);
          reject(new Error('This phone didn’t answer in time'));
        }, DATA_MS);
        this.calls.set(id, {
          resolve: (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        });
        this.post({ v: 1, type: 'data', id, method, params: JSON.stringify(params) });
      });
    const data: PageData = {
      queryBase: async (base, view) =>
        (await call('bases.query', {
          base,
          ...(view !== undefined ? { view } : {}),
        })) as Awaited<ReturnType<PageData['queryBase']>>,
      searchNotes: async (query, limit) =>
        (await call('notes.search', { query, limit })) as Awaited<
          ReturnType<PageData['searchNotes']>
        >,
      readNote: async (id) =>
        (await call('notes.read', { id })) as Awaited<ReturnType<PageData['readNote']>>,
      listTags: async () =>
        (await call('tags.list', {})) as Awaited<ReturnType<PageData['listTags']>>,
      onChange: (listener) => {
        this.changeListeners.add(listener);
        return () => this.changeListeners.delete(listener);
      },
    };
    return {
      grant: () => this.grantOf(noteId),
      ask: (asks) =>
        new Promise<void>((resolve) => {
          // A prompt still waiting (a reload while it shows) is answered with this one.
          const earlier = this.asking;
          this.asking = {
            noteId,
            asks,
            done: () => {
              earlier?.done();
              resolve();
            },
          };
          this.post({
            v: 1,
            type: 'askAccess',
            noteId,
            title: readTitle(open.replica.doc),
            items: pageAccessItems(asks),
          });
        }),
      data,
      chat: {
        status: () => {
          const active = readThreads(open.replica.doc)
            .filter((t) => t.status === 'open' && t.target && isNoteThread(t))
            .reduce<ReturnType<typeof readThreads>[number] | null>(
              (newest, each) => (!newest || each.created > newest.created ? each : newest),
              null,
            );
          return active?.target
            ? { connected: true, targetLabel: active.target.label }
            : { connected: false };
        },
        send: (message) => {
          const active = readThreads(open.replica.doc)
            .filter((t) => t.status === 'open' && t.target && isNoteThread(t))
            .reduce<ReturnType<typeof readThreads>[number] | null>(
              (newest, each) => (!newest || each.created > newest.created ? each : newest),
              null,
            );
          if (active) {
            const at = Date.now();
            addComment(open.replica.doc, active.id, {
              id: ulid(),
              author: PHONE_AUTHOR,
              body: message,
              at,
            });
            if (active.target) markWaiting(open.replica.doc, active.id, active.target.session, at);
            this.ui(noteId, { action: 'chatSent', thread: active.id });
            return Promise.resolve({ sent: true });
          }
          this.ui(noteId, { action: 'openChat', draft: message });
          return Promise.resolve({ sent: false });
        },
      },
    };
  }

  private handle(message: ToEditor): void {
    switch (message.type) {
      case 'open':
        this.open(message);
        return;
      case 'remote':
        if (this.current?.noteId === message.noteId) {
          try {
            this.current.replica.applyUpdate(fromBase64(message.update), FROM_APP);
          } catch (error) {
            this.fail(
              message.noteId,
              `An edit from the server could not be read: ${String(error)}`,
            );
          }
        }
        return;
      case 'flush':
        if (this.current?.noteId === message.noteId) this.current.flush();
        return;
      case 'close':
        if (this.current?.noteId === message.noteId) this.close();
        this.post({ v: BRIDGE_VERSION, type: 'closed', noteId: message.noteId });
        return;
      case 'compact': {
        let compacted: Compacted | null;
        try {
          compacted = compact(message.updates);
        } catch (error) {
          this.fail(message.noteId, `Stored edits could not be merged: ${String(error)}`);
          return;
        }
        if (compacted) {
          this.post({ v: BRIDGE_VERSION, type: 'compacted', noteId: message.noteId, compacted });
        }
        return;
      }
      case 'theme': {
        const theme = builtInTheme(message.theme['id']) ?? parseTheme(message.theme)?.theme;
        if (theme) applyThemeTo(this.window.document.documentElement, theme, message.variant);
        return;
      }
      case 'fileStored': {
        const waiting = this.storing.get(message.path);
        this.storing.delete(message.path);
        for (const done of waiting ?? []) done(message.ok);
        return;
      }
      case 'commentDraft':
      case 'commentCreate':
      case 'commentReply':
      case 'commentEdit':
      case 'commentDelete':
      case 'commentDeleteThread':
      case 'commentStatus':
      case 'commentTarget':
      case 'commentActive':
      case 'commentSessions':
        if (this.current?.noteId === message.noteId) {
          this.current.comments.handle(message);
        }
        return;
      // The Metadata sheet's changes, on the item's own document as on a note's.
      case 'setTag':
      case 'setDescription':
      case 'setAiDescription':
      case 'answerDescription':
      case 'setProperty':
      case 'renameProperty':
      case 'retypeProperty':
      case 'removeProperty':
        if (this.current?.noteId === message.noteId) {
          const problem = this.current.editable
            ? changeDetails(this.current.replica.doc, message)
            : 'It cannot be changed here';
          if (problem) this.notice(message.noteId, problem);
        }
        return;
      default:
        // The editor's other messages (the formatting bar, fonts, symbols…) mean nothing here.
        return;
    }
  }

  private open(message: Extract<ToEditor, { type: 'open' }>): void {
    this.close();
    const { noteId } = message;
    const replica = createYjs14Replica();
    let compacted: Compacted | null;
    let compactedPending: Compacted | null;
    try {
      for (const stored of [...message.synced, ...message.pending]) {
        replica.applyUpdate(fromBase64(stored.update), FROM_APP);
      }
      compacted = compact(message.synced);
      compactedPending = compact(message.pending);
    } catch (error) {
      replica.destroy();
      this.fail(noteId, `The item’s stored data could not be read: ${String(error)}`);
      return;
    }
    const doc = replica.doc;
    let title = readTitle(doc);
    let unsent: Uint8Array<ArrayBuffer>[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let firstUnsentAt: number | null = null;
    const flush = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      firstUnsentAt = null;
      if (unsent.length === 0) return;
      const update = unsent.length === 1 ? unsent[0]! : Y.mergeUpdates(unsent);
      unsent = [];
      this.post({ v: BRIDGE_VERSION, type: 'update', noteId, update: toBase64(update) });
    };
    const comments = new NoteComments(noteId, replica, null, {
      post: (each) => this.post(each),
      notice: (text) => this.notice(noteId, text),
      editable: () => message.editable && this.current?.noteId === noteId,
      restoreCaptured: () => false,
      now: () => Date.now(),
      author: () => PHONE_AUTHOR,
      flush,
      // A thread picked in the sheet: the viewer shows its lines or element (PEN-297 T8).
      reveal: (threadId) => this.viewer?.showThread(threadId),
    });
    // Its details for the Metadata sheet, as a note's: sent as it opens and when they change,
    // read at most every INFO_EVERY_MS. Its links are the engine's to find, in its plugin's files.
    let lastTags: string | null = null;
    let lastInfo = '';
    let infoTimer: ReturnType<typeof setTimeout> | null = null;
    const sendDetails = () => {
      infoTimer = null;
      const tags = frontmatterTags(doc);
      if (tags.join('\n') !== lastTags) {
        lastTags = tags.join('\n');
        this.post({ v: BRIDGE_VERSION, type: 'tags', noteId, tags });
      }
      const details = noteDetails(noteId, doc);
      const key = JSON.stringify(details);
      if (key === lastInfo) return;
      lastInfo = key;
      this.post({
        v: BRIDGE_VERSION,
        type: 'noteInfo',
        noteId,
        ...details,
        links: [],
        unresolved: [],
        footnotes: [],
      });
    };
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      comments.changed(true);
      infoTimer ??= setTimeout(sendDetails, INFO_EVERY_MS);
      const now = readTitle(doc);
      if (now !== title) {
        title = now;
        this.post({ v: BRIDGE_VERSION, type: 'title', noteId, title: now });
      }
      if (origin === FROM_APP) return;
      unsent.push(update as Uint8Array<ArrayBuffer>);
      firstUnsentAt ??= Date.now();
      if (timer !== null) clearTimeout(timer);
      // Edits that never pause still go within EDIT_MAX_WAIT_MS.
      const wait = Math.max(
        0,
        Math.min(EDIT_IDLE_MS, firstUnsentAt + EDIT_MAX_WAIT_MS - Date.now()),
      );
      timer = setTimeout(flush, wait);
    };
    doc.on('update', onUpdate);
    this.current = {
      noteId,
      replica,
      comments,
      editable: message.editable,
      flush,
      destroy: () => {
        flush();
        if (infoTimer !== null) clearTimeout(infoTimer);
        doc.off('update', onUpdate);
        comments.destroy();
        replica.destroy();
      },
    };
    this.post({
      v: BRIDGE_VERSION,
      type: 'opened',
      noteId,
      title,
      compacted,
      compactedPending,
    });
    sendDetails();
    comments.start();
    void this.showWhenReady();
  }

  private close(): void {
    this.panel?.dispose();
    this.panel = null;
    this.viewer?.dispose();
    this.viewer = null;
    this.viewerFrame = null;
    this.elements.viewer.replaceChildren();
    this.elements.panel.replaceChildren();
    this.elements.panel.hidden = true;
    this.current?.destroy();
    this.current = null;
  }

  /** Shows the viewer once both the item and its plugin have arrived. */
  private async showWhenReady(): Promise<void> {
    const open = this.current;
    const plugin = this.plugin;
    if (!open || !plugin || plugin.noteId !== open.noteId || this.viewer) return;
    const noteId = open.noteId;
    try {
      const shown = this.load(plugin);
      if (this.current !== open || this.viewer) return;
      const kind = shown.plugin.kinds.find(
        (each) => `${shown.plugin.id}/${each.id}` === plugin.kind,
      );
      if (!kind) throw new Error('It doesn’t show this kind of item.');
      this.shown = shown;
      const frame = await this.frame(open, shown, kind.viewer, kind.name, (started) => {
        this.viewerFrame = started;
        if (this.view) started.emit('item.view', { view: this.view });
      });
      if (this.current !== open) {
        frame.dispose();
        return;
      }
      this.viewer = frame;
      this.elements.viewer.replaceChildren(frame.element);
      this.post({
        v: 1,
        type: 'shown',
        noteId,
        state: 'shown',
        why: null,
        panels: this.panelsOf(shown).map((each) => ({ id: each.id, title: each.title })),
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.elements.problem.textContent = `${this.plugin?.pluginId ?? 'The plugin'} couldn’t open: ${why}`;
      this.elements.problem.hidden = false;
      this.post({ v: 1, type: 'shown', noteId, state: 'failed', why, panels: [] });
    }
  }

  /**
   * A plugin's layout of a base's view (PEN-376): its frame in the viewer, started with the
   * shared code the Mac's base page runs, given the view's rows the app sends and again as they
   * change. Opening a note and the frame's toasts and links go to the app as an item's do.
   */
  private async showBaseView(message: Extract<ToPlugin, { type: 'baseView' }>): Promise<void> {
    this.baseView?.dispose();
    const { noteId } = message;
    const view: NonNullable<PluginHost['baseView']> = {
      noteId,
      state: message.state,
      changed: null,
      dispose: () => undefined,
    };
    this.baseView = view;
    this.elements.problem.hidden = true;
    try {
      const shown = this.load({
        v: 1,
        type: 'plugin',
        noteId,
        kind: '',
        pluginId: message.pluginId,
        files: message.files,
      });
      const layout = shown.plugin.baseViews.find((each) => each.type === message.layout);
      if (!layout) throw new Error('It doesn’t draw this layout.');
      const started = await startBaseViewFrame({
        platform: this.platform,
        plugin: { id: shown.plugin.id, name: shown.plugin.name },
        grant: { permissions: shown.plugin.permissions, network: shown.plugin.network },
        ...shown.files,
        manifest: layout,
        // The app sends core's LayoutState as the engine page made it.
        state: () => view.state as unknown as BaseViewState,
        actions: {
          openNote: (id) => this.ui(noteId, { action: 'openNote', id }),
          setSettings: (settings) =>
            this.post({ v: 1, type: 'baseViewSettings', noteId, settings }),
        },
        ui: {
          toast: (text, tone) => this.ui(noteId, { action: 'toast', text, tone }),
          openNote: (id) => this.ui(noteId, { action: 'openNote', id }),
          openLink: (url) => this.ui(noteId, { action: 'openLink', url }),
        },
      });
      if (this.baseView !== view) {
        started.dispose();
        return;
      }
      if (!started.url) throw new Error('Plugins can’t open here.');
      view.changed = started.changed;
      view.dispose = () => {
        started.dispose();
        this.elements.viewer.replaceChildren();
      };
      const element = this.window.document.createElement('iframe');
      element.className = 'plugin-frame';
      element.setAttribute('sandbox', 'allow-scripts allow-forms');
      element.title = layout.name;
      element.dataset['testid'] = 'base-layout-frame';
      element.src = started.url;
      this.elements.viewer.replaceChildren(element);
      this.post({ v: 1, type: 'shown', noteId, state: 'shown', why: null, panels: [] });
    } catch (error) {
      if (this.baseView !== view) return;
      const why = error instanceof Error ? error.message : String(error);
      this.elements.problem.textContent = `The plugin couldn’t show this view: ${why}`;
      this.elements.problem.hidden = false;
      this.post({ v: 1, type: 'shown', noteId, state: 'failed', why, panels: [] });
    }
  }

  /** The plugin's manifest and files. */
  private load(plugin: Extract<ToPlugin, { type: 'plugin' }>): Shown {
    if (plugin.files === null) {
      const manifest = SHIPPED.find((each) => each.id === plugin.pluginId);
      if (!manifest) throw new Error('It isn’t one of Penmoss’s.');
      const assets = shippedAssets(manifest.id);
      if (!assets) throw new Error('The app is missing its files.');
      return { plugin: manifest, files: { assets }, kind: plugin.kind };
    }
    const files = notebookBundle(plugin.files);
    const raw = files.get(MANIFEST_FILE);
    let json: unknown;
    try {
      json = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
    } catch {
      json = null;
    }
    const parsed = parseManifest(json);
    if (!parsed.ok || parsed.manifest.id !== plugin.pluginId) {
      throw new Error('Its penmoss-plugin.json isn’t one this app can read.');
    }
    return { plugin: parsed.manifest, files: { files }, kind: plugin.kind };
  }

  /** The kind's panels: only its own plugin's (A1818). */
  private panelsOf(shown: Shown): PanelManifest[] {
    return shown.plugin.panels.filter(
      (panel) => !panel.when || shown.kind === `${shown.plugin.id}/${panel.when.slice(5)}`,
    );
  }

  private async showPanel(id: string | null): Promise<void> {
    const open = this.current;
    const shown = this.shown;
    if (this.panel?.id === id) return;
    this.panel?.dispose();
    this.panel = null;
    this.elements.panel.replaceChildren();
    this.elements.panel.hidden = true;
    if (id === null || !open || !shown) return;
    const panel = this.panelsOf(shown).find((each) => each.id === id);
    if (!panel) return;
    try {
      const frame = await this.frame(open, shown, panel.view, panel.title);
      if (this.current !== open || this.panel) {
        frame.dispose();
        return;
      }
      this.panel = { id, dispose: frame.dispose };
      this.elements.panel.replaceChildren(frame.element);
      this.elements.panel.hidden = false;
    } catch (error) {
      this.fail(open.noteId, `${panel.title} couldn’t open: ${String(error)}`);
    }
  }

  /** A frame of the plugin's on the item: its iframe, and the way to end it. */
  private async frame(
    open: OpenItem,
    shown: Shown,
    entry: string,
    title: string,
    onStarted?: (frame: StartedFrame) => void,
  ): Promise<{
    readonly element: HTMLIFrameElement;
    readonly dispose: () => void;
    readonly showThread: (thread: string) => void;
  }> {
    const noteId = open.noteId;
    const started = await startPluginFrame({
      platform: this.platform,
      plugin: { id: shown.plugin.id, name: shown.plugin.name },
      grant: { permissions: shown.plugin.permissions, network: shown.plugin.network },
      ...shown.files,
      entry,
      item: {
        id: noteId,
        kind: shown.kind,
        title: readTitle(open.replica.doc),
        doc: open.replica.doc,
      },
      ui: {
        toast: (text, tone) => this.ui(noteId, { action: 'toast', text, tone }),
        openNote: (id) => this.ui(noteId, { action: 'openNote', id }),
        openLink: (url) => this.ui(noteId, { action: 'openLink', url }),
      },
      comments: {
        compose: (draft) => {
          // On lines or an element (PEN-297 T8): the sheet opens on the place taken here.
          if (draft && this.current?.noteId === noteId) {
            this.current.comments.itemDraft(draft);
            this.ui(noteId, { action: 'compose', placed: true });
          } else {
            this.ui(noteId, { action: 'compose' });
          }
          return true;
        },
        reveal: (thread) => {
          this.ui(noteId, { action: 'reveal', thread });
          return true;
        },
      },
      ...(onStarted ? { onStarted } : {}),
      access: this.access(open),
    });
    if (!started.url) throw new Error('Plugins can’t open here.');
    const element = this.window.document.createElement('iframe');
    element.className = 'plugin-frame';
    element.setAttribute('sandbox', FRAME_SANDBOX);
    // Fullscreen is delegated (PEN-359): a page's video or requestFullscreen() after a tap.
    element.setAttribute('allow', FRAME_ALLOW);
    element.setAttribute('allowfullscreen', '');
    element.title = title;
    element.dataset['testid'] = 'plugin-frame';
    element.src = started.url;
    return { element, dispose: started.dispose, showThread: started.showThread };
  }

  /** Hands `bytes` to the app to keep as an attachment; resolves with its path once kept. */
  private async store(bytes: Uint8Array, ext: string): Promise<string> {
    const noteId = this.current?.noteId;
    if (!noteId) throw new Error('No item is open');
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new Error('Files over 50 MB can’t be added');
    const name = `file.${ext}`;
    const owned = new Uint8Array(bytes);
    const path = filePath(
      await sha256Hex(owned),
      sniffFileType(owned.subarray(0, SNIFF_BYTES)),
      name,
    );
    const stored = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), STORE_FILE_MS);
      const waiting = this.storing.get(path) ?? [];
      waiting.push((ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
      this.storing.set(path, waiting);
    });
    // The message, then its bytes as the very next one (A304).
    this.post({ v: BRIDGE_VERSION, type: 'file', noteId, path, name, size: owned.byteLength });
    this.postBytes(owned);
    if (!(await stored)) throw new Error('It couldn’t be stored on this phone');
    return path;
  }

  private ui(noteId: string, action: FrameUiAction): void {
    this.post({ v: 1, type: 'ui', noteId, ...action });
  }

  private notice(noteId: string, message: string): void {
    this.post({ v: BRIDGE_VERSION, type: 'notice', noteId, message });
  }

  private fail(noteId: string | null, message: string): void {
    this.post({ v: BRIDGE_VERSION, type: 'error', noteId, message });
  }
}

/** JSON the app passed on, or null when it isn't. */
function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
