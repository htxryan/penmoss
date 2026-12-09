/**
 * The plug-in page's host (PEN-296 T4, P6): a plug-in's item on the phone, in a WebView of its
 * own apart from the note's editor page. It owns the item's Yjs document, built from the update
 * bytes the app stores, and hands each local change back as bytes, through the editor's own
 * messages, so the app's NoteEditorController syncs it as it syncs a note (A11: Kotlin never
 * reads Yjs). Its comment threads are listed and written for the Comments sheet by the editor's
 * `NoteComments`, whole-item only.
 *
 * The item shows in its plug-in's viewer: a runner frame sandboxed to scripts, started with the
 * shared `@penmoss/plugins/frame` code every platform runs, so the API and its checks are the
 * web's and the Mac's. Each frame's runner page and CSP are made here and served by the app at
 * the runner's own origin once it has them; a frame never gets the app's bridge (its origin is
 * opaque), and only frames whose token this page made are started.
 */
import { FrameHost } from '@penmoss/plugin-runner/host';
import { frameCsp, runnerPage } from '@penmoss/plugin-runner/serve';
import {
  MANIFEST_FILE,
  parseManifest,
  SHIPPED,
  type Manifest,
  type PanelManifest,
} from '@penmoss/plugins';
import {
  followTheme,
  frameTheme,
  startPluginFrame,
  type FramePlatform,
  type FrameSigner,
} from '@penmoss/plugins/frame';
import type { CommentAuthor } from '@penmoss/model/comments';
import { readTitle } from '@penmoss/model/note';
import { createYjs14Replica, type Yjs14Replica } from '@penmoss/model/yjs14';
import { applyThemeTo, builtInTheme, COLOUR_TOKENS, parseTheme } from '@penmoss/ui/theme';
import * as Y from '@y/y';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { NoteComments, PHONE_AUTHOR } from './comments';
import { compact, EDIT_IDLE_MS, EDIT_MAX_WAIT_MS, FROM_APP } from './host-support';
import { parseToEditor } from './parse-to-editor';
import { notebookBundle, shippedBundle } from './plugin-bundle';
import {
  parseToPlugin,
  RUNNER_ORIGIN,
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
  /** What the page says when the plug-in couldn't open. */
  readonly problem: HTMLElement;
}

const COLOURS = COLOUR_TOKENS.flatMap((token) => token.css);

/** A random id or token, base64url. */
function randomText(bytes: number): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

interface OpenItem {
  readonly noteId: string;
  readonly replica: Yjs14Replica;
  readonly comments: NoteComments;
  readonly flush: () => void;
  readonly destroy: () => void;
}

interface Shown {
  readonly plugin: Manifest;
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly kind: string;
}

export class PluginHost {
  private current: OpenItem | null = null;
  private plugin: Extract<ToPlugin, { type: 'plugin' }> | null = null;
  private shown: Shown | null = null;
  private viewer: { readonly dispose: () => void } | null = null;
  private panel: { readonly id: string; readonly dispose: () => void } | null = null;
  private commentAuthor: CommentAuthor = PHONE_AUTHOR;
  /** Frames the app is registering: each resolves once it serves them. */
  private readonly registering = new Map<string, () => void>();
  private readonly host: FrameHost;
  private readonly platform: FramePlatform;

  constructor(
    private readonly elements: PluginElements,
    private readonly post: (message: FromEditor | FromPlugin) => void,
    private readonly window: Window,
  ) {
    this.host = new FrameHost(window);
    const root = window.document.documentElement;
    followTheme(root, COLOURS, (theme) => this.host.broadcast('theme', theme));
    this.platform = {
      host: () => this.host,
      sign: this.sign,
      theme: () => frameTheme(root, COLOURS),
      // A page's pictures and fonts, served by the app on this page's own origin.
      attachment: async (ref) => {
        const response = await fetch(`/${ref}`);
        return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
      },
    };
  }

  start(): void {
    this.post({ v: BRIDGE_VERSION, type: 'ready' });
  }

  /** One raw message from the app: the plug-in page's own, or one of the editor's. */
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
        this.registering.get(message.id)?.();
        this.registering.delete(message.id);
        return;
      case 'panel':
        if (this.current?.noteId === message.noteId) void this.showPanel(message.panel);
        return;
    }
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
      case 'commentAuthor':
        this.commentAuthor = { id: message.id, kind: 'device', label: message.label };
        return;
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
      this.fail(noteId, `The item's stored data could not be read: ${String(error)}`);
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
      notice: (text) => this.post({ v: BRIDGE_VERSION, type: 'notice', noteId, message: text }),
      editable: () => message.editable && this.current?.noteId === noteId,
      restoreCaptured: () => false,
      now: () => Date.now(),
      author: () => this.commentAuthor,
      flush,
    });
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      comments.changed(true);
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
      flush,
      destroy: () => {
        flush();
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
    comments.start();
    void this.showWhenReady();
  }

  private close(): void {
    this.panel?.dispose();
    this.panel = null;
    this.viewer?.dispose();
    this.viewer = null;
    this.elements.viewer.replaceChildren();
    this.elements.panel.replaceChildren();
    this.elements.panel.hidden = true;
    this.current?.destroy();
    this.current = null;
  }

  /** Shows the viewer once both the item and its plug-in have arrived. */
  private async showWhenReady(): Promise<void> {
    const open = this.current;
    const plugin = this.plugin;
    if (!open || !plugin || plugin.noteId !== open.noteId || this.viewer) return;
    const noteId = open.noteId;
    try {
      const shown = await this.load(plugin);
      if (this.current !== open || this.viewer) return;
      const kind = shown.plugin.kinds.find(
        (each) => `${shown.plugin.id}/${each.id}` === plugin.kind,
      );
      if (!kind) throw new Error('It doesn’t show this kind of item.');
      this.shown = shown;
      const frame = await this.frame(open, shown, kind.viewer, kind.name);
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
      this.elements.problem.textContent = `${this.plugin?.pluginId ?? 'The plug-in'} couldn’t open: ${why}`;
      this.elements.problem.hidden = false;
      this.post({ v: 1, type: 'shown', noteId, state: 'failed', why, panels: [] });
    }
  }

  /** The plug-in's manifest and files. */
  private async load(plugin: Extract<ToPlugin, { type: 'plugin' }>): Promise<Shown> {
    if (plugin.files === null) {
      const manifest = SHIPPED.find((each) => each.id === plugin.pluginId);
      if (!manifest) throw new Error('It isn’t one of Penmoss’s.');
      return {
        plugin: manifest,
        files: await shippedBundle(manifest.id),
        kind: plugin.kind,
      };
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
    return { plugin: parsed.manifest, files, kind: plugin.kind };
  }

  /** The kind's panels: only its own plug-in's (A1818). */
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

  /** A frame of the plug-in's on the item: its iframe, and the way to end it. */
  private async frame(
    open: OpenItem,
    shown: Shown,
    entry: string,
    title: string,
  ): Promise<{ readonly element: HTMLIFrameElement; readonly dispose: () => void }> {
    const noteId = open.noteId;
    const started = await startPluginFrame({
      platform: this.platform,
      plugin: { id: shown.plugin.id, name: shown.plugin.name },
      grant: { permissions: shown.plugin.permissions, network: shown.plugin.network },
      files: shown.files,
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
        compose: () => {
          this.ui(noteId, { action: 'compose' });
          return true;
        },
        reveal: (thread) => {
          this.ui(noteId, { action: 'reveal', thread });
          return true;
        },
      },
    });
    if (!started.url) throw new Error('Plug-ins can’t open here.');
    const element = this.window.document.createElement('iframe');
    element.className = 'plugin-frame';
    element.setAttribute('sandbox', 'allow-scripts');
    element.title = title;
    element.dataset['testid'] = 'plugin-frame';
    element.src = started.url;
    return { element, dispose: started.dispose };
  }

  private ui(noteId: string, action: FrameUiAction): void {
    this.post({ v: 1, type: 'ui', noteId, ...action });
  }

  /**
   * A frame's runner URL and token: its page and CSP made here, handed to the app to serve at the
   * runner's origin, and used once the app says it serves them.
   */
  private readonly sign: FrameSigner = (request) => {
    const id = randomText(18);
    const token = randomText(32);
    const csp = frameCsp(
      {
        v: 1,
        kind: request.kind,
        network: request.network,
        frames: request.frames,
        exp: 0,
        nonce: id,
      },
      RUNNER_ORIGIN,
      '/frame',
    );
    const ready = new Promise<void>((resolve) => this.registering.set(id, resolve));
    this.post({
      v: 1,
      type: 'frame',
      id,
      csp,
      html: runnerPage(token, request.kind),
      network: [...request.network],
    });
    return ready.then(() => ({ url: `${RUNNER_ORIGIN}/frame?n=${id}`, token }));
  };

  private fail(noteId: string | null, message: string): void {
    this.post({ v: BRIDGE_VERSION, type: 'error', noteId, message });
  }
}
