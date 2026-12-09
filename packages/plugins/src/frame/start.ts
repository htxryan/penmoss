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

interface PluginFrameOptions {
  readonly platform: FramePlatform;
  readonly plugin: { readonly id: string; readonly name: string };
  /** What this device allowed the plug-in. */
  readonly grant: Pick<PluginGrant, 'permissions' | 'network'>;
  /** Every file the plug-in's frames run from, by its path inside the plug-in. */
  readonly files: ReadonlyMap<string, Uint8Array>;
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
}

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
    });
    if (!signed) {
      dispose();
      return { url: null, dispose: () => undefined };
    }
    undo = platform.host().expect(signed.token, {
      start: {
        kind: 'plugin',
        entry: options.entry,
        files: [...options.files],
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
