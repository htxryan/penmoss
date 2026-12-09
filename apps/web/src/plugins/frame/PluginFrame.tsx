/**
 * A plug-in's frame (PEN-296 T3): its viewer for an item, or one of its panels. The frame is a
 * runner sandboxed to scripts, signed for what the plug-in was allowed when it was turned on;
 * it starts with the plug-in's files and answers to the item's API.
 */
import type { StartedFrame } from '@penmoss/plugin-runner/host';
import type { RegisteredPlugin } from '@penmoss/plugins';
import { useEffect, useState } from 'react';
import type * as Y from '@y/y';
import { useSource } from '../../sources/hooks';
import { plugins } from '../service';
import { frameHost, frameTheme, signFrame } from './frames';
import { pluginBundle } from './bundle';
import type { ItemPanelControl } from '../ItemPanel';
import { commentsApi } from './comments-api';
import { itemApi } from './item-api';
import { frameOpened } from './open-frames';
import { pageFrames } from './page-frames';

type State = { readonly key: string } & (
  | { readonly at: 'opening' }
  | { readonly at: 'shown'; readonly url: string }
  | { readonly at: 'failed'; readonly why: string }
);

export function PluginFrame({
  plugin,
  entry,
  item,
  title,
  panel,
  testId = 'plugin-frame',
}: {
  readonly plugin: RegisteredPlugin;
  /** The plug-in file to open: its kind's viewer, or a panel's view. */
  readonly entry: string;
  readonly item: {
    readonly id: string;
    readonly kind: string;
    readonly title: string;
    readonly doc: Y.Doc;
  };
  /** The frame's accessible name. */
  readonly title: string;
  /** The item page's side panel, for comment calls. */
  readonly panel?: { readonly current: ItemPanelControl | null };
  readonly testId?: string;
}) {
  const source = useSource();
  const grant = source ? plugins.grantOf(source.id, plugin.id) : null;
  const grantKey = JSON.stringify(grant);
  // The frame starts again only for another item, entry, plug-in or grant.
  const key = JSON.stringify([source?.id, plugin.id, entry, item.id, grantKey]);
  const [current, setState] = useState<State>({ key, at: 'opening' });
  const state: State = current.key === key ? current : { key, at: 'opening' };
  useEffect(() => {
    if (!source || !grant) return;
    let live = true;
    let undo: (() => void) | null = null;
    const api = itemApi(item.doc);
    const comments = commentsApi({
      doc: item.doc,
      allowed: grant.permissions.includes('comments'),
      panel,
    });
    let viewer: StartedFrame | null = null;
    let closeOpen: (() => void) | null = null;
    const pages = pageFrames({
      source,
      doc: item.doc,
      item: { id: item.id, kind: item.kind, title: item.title },
      allowed: grant.permissions.includes('contentFrames'),
      viewer: () => viewer,
    });
    void (async () => {
      try {
        const files = await pluginBundle(source, plugin);
        const signed = await signFrame({
          kind: 'plugin',
          network: grant.network,
          frames: grant.permissions.includes('contentFrames'),
        });
        if (!live) return;
        if (!signed) {
          setState({ key, at: 'failed', why: 'Plug-ins can’t open here.' });
          return;
        }
        undo = frameHost().expect(signed.token, {
          start: {
            kind: 'plugin',
            entry,
            files: [...files],
            theme: frameTheme(),
            context: {
              item: { id: item.id, kind: item.kind, title: item.title },
              plugin: { id: plugin.id, name: plugin.manifest.name },
            },
          },
          handlers: { ...api.handlers, ...comments.handlers, ...pages.handlers },
          onStarted: (frame) => {
            viewer = frame;
            // A frame that reloads starts again: the palette knows only its newest start.
            closeOpen?.();
            closeOpen = frameOpened(plugin.id, item.kind, frame);
            api.started(frame);
            comments.started(frame);
          },
        });
        setState({ key, at: 'shown', url: signed.url });
      } catch (error) {
        if (live)
          setState({
            key,
            at: 'failed',
            why: error instanceof Error ? error.message : String(error),
          });
      }
    })();
    return () => {
      live = false;
      undo?.();
      closeOpen?.();
      pages.dispose();
      comments.dispose();
      api.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names what it depends on.
  }, [key, item.doc]);
  if (state.at === 'failed') {
    return (
      <p className="plugin-frame-problem" role="alert" data-testid={`${testId}-problem`}>
        {plugin.manifest.name} couldn’t open: {state.why}
      </p>
    );
  }
  if (state.at === 'opening') {
    return (
      <p className="graph-loading" role="status">
        <span className="spinner" aria-hidden="true" />
        Opening…
      </p>
    );
  }
  return (
    <iframe
      className="plugin-frame"
      sandbox="allow-scripts"
      src={state.url}
      title={title}
      data-testid={testId}
      data-plugin={plugin.id}
    />
  );
}
