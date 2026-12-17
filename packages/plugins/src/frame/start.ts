/**
 * A plugin's frame, started (PEN-296 T3, T4): its viewer for an item, or one of its panels, on
 * any platform. The frame is signed for what the plugin was allowed when it was turned on,
 * starts with the plugin's files and answers to the item's API, its comments and its page
 * frames. The web app's PluginFrame and Android's plugin page both start frames here.
 */
import type { ItemDraft } from './comments-api';
import type { StartedFrame } from '@penmoss/plugin-runner/host';
import type * as Y from '@y/y';
import type { PluginGrant } from '../state';
import { commentsApi } from './comments-api';
import { itemApi, type UiActions } from './item-api';
import { pageFrames, type FramePlatform, type PageAccess } from './page-frames';
import { blockApi } from './block-api';
import { baseViewApi } from './base-view-api';

/**
 * Where a frame's files come from: a notebook plugin's bundle by path, or a shipped plugin's
 * folder on the app's own origin, loaded by URL (P11).
 */
type PluginFiles =
  { readonly files: ReadonlyMap<string, Uint8Array> } | { readonly assets: string };

function startFiles(from: PluginFiles): {
  files: [string, Uint8Array][];
  assets?: string;
} {
  return 'assets' in from ? { files: [], assets: from.assets } : { files: [...from.files] };
}

type PluginFrameOptions = PluginFiles & {
  readonly platform: FramePlatform;
  readonly plugin: { readonly id: string; readonly name: string };
  /** What this device allowed the plugin. */
  readonly grant: Pick<PluginGrant, 'permissions' | 'network'>;
  /** The plugin file to open: its kind's viewer, or a panel's view. */
  readonly entry: string;
  readonly item: {
    readonly id: string;
    readonly kind: string;
    readonly title: string;
    readonly doc: Y.Doc;
  };
  readonly ui: UiActions;
  /** Opens the app's Comments to write a thread, or at a thread; false where they can't. */
  readonly comments: {
    /** A thread on the item, or on lines or an element of it (`draft`, PEN-297 T8). */
    readonly compose: (draft?: ItemDraft) => boolean;
    readonly reveal: (id: string) => boolean;
  };
  /** The frame started (again, after a reload). */
  readonly onStarted?: (frame: StartedFrame) => void;
  /** What its item's pages may reach on this device (Pages, PEN-297 T7); none without. */
  readonly access?: PageAccess;
};

/** The frame's runner URL, or null where frames can't run; `dispose` ends it. */
export async function startPluginFrame(options: PluginFrameOptions): Promise<{
  readonly url: string | null;
  /** Shows a thread the app's panel picked in the frame (its lines, its element). */
  readonly showThread: (thread: string) => void;
  readonly dispose: () => void;
}> {
  const { platform, plugin, grant, item } = options;
  const api = itemApi(item.doc, options.ui, platform.store);
  const comments = commentsApi({
    doc: item.doc,
    allowed: grant.permissions.includes('comments'),
    ...options.comments,
  });
  let viewer: StartedFrame | null = null;
  const pages = pageFrames({
    platform,
    doc: item.doc,
    item: { id: item.id, kind: item.kind, title: item.title },
    allowed: grant.permissions.includes('contentFrames'),
    viewer: () => viewer,
    access: options.access,
    ui: options.ui,
    ...('assets' in options ? { runtimeAssets: `${options.assets}runtime/` } : {}),
  });
  let undo: (() => void) | null = null;
  const dispose = () => {
    undo?.();
    pages.dispose();
    comments.dispose();
    api.dispose();
  };
  try {
    const signed = await platform.sign({
      kind: 'plugin',
      network: grant.network,
      frames: grant.permissions.includes('contentFrames'),
      ...('assets' in options ? { assets: options.assets } : {}),
    });
    if (!signed) {
      dispose();
      return { url: null, showThread: () => undefined, dispose: () => undefined };
    }
    undo = platform.host().expect(signed.token, {
      start: {
        kind: 'plugin',
        entry: options.entry,
        ...startFiles(options),
        theme: platform.theme(),
        context: {
          item: { id: item.id, kind: item.kind, title: item.title },
          plugin: { id: plugin.id, name: plugin.name },
        },
      },
      handlers: { ...api.handlers, ...comments.handlers, ...pages.handlers },
      onStarted: (frame) => {
        viewer = frame;
        api.started(frame);
        comments.started(frame);
        options.onStarted?.(frame);
      },
    });
    return { url: signed.url, showThread: comments.show, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/**
 * A plugin's block editor, started (PEN-296 T10): its `editor` file over the window, opened on
 * a block's source (or none), answering to the block API. `finish` is the app's Done.
 */
export async function startBlockFrame(
  options: {
    readonly platform: FramePlatform;
    readonly plugin: { readonly id: string; readonly name: string };
    readonly grant: Pick<PluginGrant, 'network'>;
    readonly entry: string;
    readonly onStarted?: (frame: StartedFrame) => void;
  } & PluginFiles &
    Parameters<typeof blockApi>[0],
): Promise<{
  readonly url: string | null;
  readonly finish: () => boolean;
  readonly dispose: () => void;
}> {
  const { platform, plugin } = options;
  const api = blockApi(options);
  const signed = await platform.sign({
    kind: 'plugin',
    network: options.grant.network,
    frames: false,
    ...('assets' in options ? { assets: options.assets } : {}),
  });
  if (!signed) return { url: null, finish: () => false, dispose: () => undefined };
  const undo = platform.host().expect(signed.token, {
    start: {
      kind: 'plugin',
      entry: options.entry,
      ...startFiles(options),
      theme: platform.theme(),
      context: { plugin: { id: plugin.id, name: plugin.name } },
    },
    handlers: api.handlers,
    onStarted: (frame) => {
      api.started(frame);
      options.onStarted?.(frame);
    },
  });
  return { url: signed.url, finish: api.finish, dispose: undo };
}

/** How long a hidden frame may take to draw a block before its placeholder stays. */
const BLOCK_RENDER_MS = 20_000;

/**
 * A block drawn in a hidden frame (PEN-296 T5): the plugin's editor in render mode, on a source
 * an agent wrote. `picture` settles with the picture the frame drew, or null when it didn't (it
 * cancelled, failed or ran out of time). The platform shows `url` in a frame no one sees, and
 * calls `dispose` once `picture` settles.
 */
export async function renderBlockFrame(
  options: {
    readonly platform: FramePlatform;
    readonly plugin: { readonly id: string; readonly name: string };
    readonly grant: Pick<PluginGrant, 'network'>;
    readonly entry: string;
    readonly source: Uint8Array;
    readonly picture: Parameters<typeof blockApi>[0]['picture'];
    readonly timeoutMs?: number;
  } & PluginFiles,
): Promise<{
  readonly url: string | null;
  readonly picture: Promise<Uint8Array | null>;
  readonly dispose: () => void;
}> {
  let settle: (picture: Uint8Array | null) => void = () => undefined;
  const picture = new Promise<Uint8Array | null>((resolve) => {
    settle = resolve;
  });
  let asking: ReturnType<typeof setInterval> | null = null;
  const timer = setTimeout(() => settle(null), options.timeoutMs ?? BLOCK_RENDER_MS);
  void picture.then(() => {
    clearTimeout(timer);
    if (asking) clearInterval(asking);
  });
  const quiet = () => undefined;
  const started = await startBlockFrame({
    platform: options.platform,
    plugin: options.plugin,
    grant: options.grant,
    entry: options.entry,
    ...('assets' in options ? { assets: options.assets } : { files: options.files }),
    open: { source: options.source, title: options.plugin.name, dark: false, render: true },
    picture: options.picture,
    actions: {
      saving: quiet,
      done: (result) => {
        settle(result.picture);
        return Promise.resolve();
      },
      cancel: () => settle(null),
    },
    ui: { toast: quiet, openNote: quiet, openLink: quiet },
    // An editor that knows nothing of render mode draws on Done: asked until it answers.
    onStarted: () => {
      asking ??= setInterval(() => started.finish(), 500);
    },
  });
  if (!started.url) settle(null);
  return { url: started.url, picture, dispose: started.dispose };
}

/**
 * A plugin's base layout, started (PEN-376): its `entry` drawing one view of a base, given the
 * view's rows and following them (`changed`). It reaches the network only as its plugin was
 * allowed, and nothing of the notebook but the view.
 */
export async function startBaseViewFrame(
  options: {
    readonly platform: FramePlatform;
    readonly plugin: { readonly id: string; readonly name: string };
    readonly grant: Pick<PluginGrant, 'permissions' | 'network'>;
    readonly onStarted?: (frame: StartedFrame) => void;
  } & PluginFiles &
    Parameters<typeof baseViewApi>[0],
): Promise<{
  readonly url: string | null;
  /** The rows or the view changed. */
  readonly changed: () => void;
  readonly dispose: () => void;
}> {
  const { platform, plugin } = options;
  if (!options.grant.permissions.includes('bases')) {
    throw new Error(`${plugin.name} wasn’t allowed to read bases on this device.`);
  }
  const api = baseViewApi(options);
  const signed = await platform.sign({
    kind: 'plugin',
    network: options.grant.network,
    frames: false,
    ...('assets' in options ? { assets: options.assets } : {}),
  });
  if (!signed) return { url: null, changed: () => undefined, dispose: () => undefined };
  const undo = platform.host().expect(signed.token, {
    start: {
      kind: 'plugin',
      entry: options.manifest.entry,
      ...startFiles(options),
      theme: platform.theme(),
      context: { plugin: { id: plugin.id, name: plugin.name } },
    },
    handlers: api.handlers,
    onStarted: (frame) => {
      api.started(frame);
      options.onStarted?.(frame);
    },
  });
  return { url: signed.url, changed: api.changed, dispose: undo };
}
