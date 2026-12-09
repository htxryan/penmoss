/**
 * A plug-in's frame, started (PEN-296 T3, T4): its viewer for an item, or one of its panels, on
 * any platform. The frame is signed for what the plug-in was allowed when it was turned on,
 * starts with the plug-in's files and answers to the item's API, its comments and its page
 * frames. The web app's PluginFrame and Android's plug-in page both start frames here.
 */
import type { StartedFrame } from '@penmoss/plugin-runner/host';
import type * as Y from '@y/y';
import type { PluginGrant } from '../state';
import { commentsApi } from './comments-api';
import { itemApi, type UiActions } from './item-api';
import { pageFrames, type FramePlatform } from './page-frames';
import { blockApi } from './block-api';

/**
 * Where a frame's files come from: a notebook plug-in's bundle by path, or a shipped plug-in's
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
  /** What this device allowed the plug-in. */
  readonly grant: Pick<PluginGrant, 'permissions' | 'network'>;
  /** The plug-in file to open: its kind's viewer, or a panel's view. */
  readonly entry: string;
  readonly item: {
    readonly id: string;
    readonly kind: string;
    readonly title: string;
    readonly doc: Y.Doc;
  };
  readonly ui: UiActions;
  /** Opens the app's Comments to write a thread, or at a thread; false where they can't. */
  readonly comments: { readonly compose: () => boolean; readonly reveal: (id: string) => boolean };
  /** The frame started (again, after a reload). */
  readonly onStarted?: (frame: StartedFrame) => void;
};

/** The frame's runner URL, or null where frames can't run; `dispose` ends it. */
export async function startPluginFrame(
  options: PluginFrameOptions,
): Promise<{ readonly url: string | null; readonly dispose: () => void }> {
  const { platform, plugin, grant, item } = options;
  const api = itemApi(item.doc, options.ui);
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
      return { url: null, dispose: () => undefined };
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
    return { url: signed.url, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

/**
 * A plug-in's block editor, started (PEN-296 T10): its `editor` file over the window, opened on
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
