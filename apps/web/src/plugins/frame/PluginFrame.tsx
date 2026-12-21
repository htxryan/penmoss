/**
 * A plugin's frame (PEN-296 T3): its viewer for an item, or one of its panels. The frame is a
 * runner sandboxed to scripts, signed for what the plugin was allowed when it was turned on;
 * it starts with the plugin's files and answers to the item's API.
 */
import {
  answer as answerAccess,
  pageAccessItems,
  type PageAccessItem,
  type RegisteredPlugin,
} from '@penmoss/plugins';
import { useEffect, useRef, useState } from 'react';
import type * as Y from '@y/y';
import { useAllSources, useSource } from '../../sources';
import { resolveInAppLink } from '../../notes';
import { PageAccessPrompt } from '../pages/PageAccessDialog';
import { webPageData } from '../pages/page-data';
import { plugins } from '../host/service';
import {
  FRAME_ALLOW,
  FRAME_SANDBOX,
  startPluginFrame,
  type PageAccess,
} from '@penmoss/plugins/frame';
import type { StartedFrame } from '@penmoss/plugin-runner/host';
import { notePath, navigate } from '../../router';
import { showToast } from '../../toasts';
import { pluginFiles } from './bundle';
import type { ItemPanelControl } from '../host/ItemPanel';
import { frameOpened } from './open-frames';
import { useFrameHost } from './use-frame-host';
import '../plugins.css';

export function PluginFrame({
  plugin,
  entry,
  item,
  title,
  panel,
  view,
  fragment,
  testId = 'plugin-frame',
}: {
  readonly plugin: RegisteredPlugin;
  /** The plugin file to open: its kind's viewer, or a panel's view. */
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
  /** How the viewer shows the item, of its kind's views (Pages' Preview, Source). */
  readonly view?: string;
  /** Optional `#anchor` fragment to scroll to inside the item (PEN-351, PEN-353). */
  readonly fragment?: string;
  readonly testId?: string;
}) {
  const source = useSource();
  const { all: allSources } = useAllSources();
  const allSourcesRef = useRef(allSources);
  useEffect(() => {
    allSourcesRef.current = allSources;
  }, [allSources]);
  const grant = source ? plugins.grantOf(source.id, plugin.id) : null;
  const grantKey = JSON.stringify(grant);
  // The frame starts again only for another item, entry, plugin or grant.
  const key = JSON.stringify([source?.id, plugin.id, entry, item.id, grantKey]);
  // What a page's page.json asks that this device never answered (PEN-297 T7), while it asks.
  const [ask, setAsk] = useState<{
    readonly items: readonly PageAccessItem[];
    readonly answer: (allow: boolean) => void;
  } | null>(null);
  const viewRef = useRef(view);
  const fragmentRef = useRef(fragment);
  const shownFrame = useRef<StartedFrame | null>(null);
  useEffect(() => {
    viewRef.current = view;
    if (view) shownFrame.current?.emit('item.view', { view });
  }, [view]);
  useEffect(() => {
    fragmentRef.current = fragment;
    if (fragment) shownFrame.current?.emit('item.fragment', { fragment });
  }, [fragment]);

  const { state, linkDialog } = useFrameHost({
    key,
    version: item.doc,
    enabled: Boolean(source && grant),
    pluginName: plugin.manifest.name,
    ...(source ? { source } : {}),
    resolveInApp: (url) => {
      const target = resolveInAppLink(url, allSourcesRef.current);
      if (!target) return false;
      navigate(target);
      return true;
    },
    start: async ({ platform, openLink, isLive, onCleanup }) => {
      if (!source || !grant) return null;
      let closeOpen: (() => void) | null = null;
      let offGrant: (() => void) | null = null;
      onCleanup(() => {
        shownFrame.current = null;
        closeOpen?.();
        offGrant?.();
      });
      const files = await pluginFiles(source, plugin);
      if (!isLive()) return null;
      const notebook = source.id;
      const grantText = () => JSON.stringify(plugins.pageGrant(notebook, item.id) ?? null);
      let seen = grantText();
      // Page Permissions… changed what it may reach: the viewer opens the page again.
      offGrant = plugins.subscribe(() => {
        const now = grantText();
        if (now === seen) return;
        seen = now;
        shownFrame.current?.emit('page.reload', {});
      });
      const access: PageAccess = {
        grant: () => plugins.pageGrant(notebook, item.id),
        ask: (asks) =>
          new Promise<void>((resolve) => {
            setAsk({
              items: pageAccessItems(asks),
              answer: (allow) => {
                const next = answerAccess(plugins.pageGrant(notebook, item.id), asks, allow);
                // The page waiting on this answer opens with it: no reload.
                seen = JSON.stringify(next);
                plugins.setPageGrant(notebook, item.id, next);
                setAsk(null);
                resolve();
              },
            });
          }),
        data: webPageData(source),
        chat: {
          status: () => panel?.current?.chatStatus() ?? { connected: false },
          send: (message) =>
            panel?.current?.sendToChat(message) ?? Promise.resolve({ sent: false }),
        },
      };
      const started = await startPluginFrame({
        platform,
        access,
        plugin: { id: plugin.id, name: plugin.manifest.name },
        grant,
        ...files,
        entry,
        item,
        ui: {
          toast: (text, tone) => showToast({ text, tone }),
          openNote: (id) => navigate(notePath(id)),
          openLink,
        },
        comments: {
          compose: (draft) => {
            if (!panel?.current) return false;
            panel.current.openComments(draft ?? true);
            return true;
          },
          reveal: (thread) => {
            if (!panel?.current) return false;
            panel.current.revealThread(thread);
            return true;
          },
        },
        onStarted: (frame) => {
          shownFrame.current = frame;
          if (viewRef.current) frame.emit('item.view', { view: viewRef.current });
          if (fragmentRef.current) frame.emit('item.fragment', { fragment: fragmentRef.current });
          // A frame that reloads starts again: the palette knows only its newest start.
          closeOpen?.();
          closeOpen = frameOpened(plugin.id, item.kind, frame);
        },
      });
      if (!isLive()) {
        started.dispose();
        return null;
      }
      // A thread picked in Comments shows in the viewer: its lines, its element (PEN-297 T8).
      const offShow = panel?.current?.onShowThread(started.showThread);
      return {
        url: started.url,
        dispose: () => {
          offShow?.();
          started.dispose();
        },
      };
    },
  });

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
    <>
      <iframe
        className="plugin-frame"
        sandbox={FRAME_SANDBOX}
        allow={FRAME_ALLOW}
        allowFullScreen
        src={state.url}
        title={title}
        data-testid={testId}
        data-plugin={plugin.id}
      />
      {ask && <PageAccessPrompt title={item.title} items={ask.items} onAnswer={ask.answer} />}
      {linkDialog}
    </>
  );
}
