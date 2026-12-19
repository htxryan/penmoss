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
import { useAllSources, useSource } from '../../sources/hooks';
import { resolveInAppLink } from '../../notes/in-app-link';
import { PageAccessPrompt } from '../PageAccessDialog';
import { webPageData } from '../page-data';
import { plugins } from '../service';
import {
  FRAME_ALLOW,
  FRAME_SANDBOX,
  startPluginFrame,
  type FramePlatform,
  type PageAccess,
} from '@penmoss/plugins/frame';
import type { StartedFrame } from '@penmoss/plugin-runner/host';
import { notePath, navigate } from '../../router';
import { showToast } from '../../toasts/toasts';
import { frameHost, frameTheme, signFrame } from './frames';
import { pluginFiles } from './bundle';
import type { ItemPanelControl } from '../ItemPanel';
import { frameOpened } from './open-frames';
import { ConfirmDialog } from '../../shell/ConfirmDialog';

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
  const [current, setState] = useState<State>({ key, at: 'opening' });
  const state: State = current.key === key ? current : { key, at: 'opening' };
  // The link a frame asked to open, while Open Link? asks; further links wait for none.
  const [link, setLink] = useState<string | null>(null);
  // What a page's page.json asks that this device never answered (PEN-297 T7), while it asks.
  const [ask, setAsk] = useState<{
    readonly items: readonly PageAccessItem[];
    readonly answer: (allow: boolean) => void;
  } | null>(null);
  const asking = useRef(false);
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
  useEffect(() => {
    if (!source || !grant) return;
    let live = true;
    let dispose: (() => void) | null = null;
    let closeOpen: (() => void) | null = null;
    let offGrant: (() => void) | null = null;
    const platform: FramePlatform = {
      host: frameHost,
      sign: signFrame,
      theme: frameTheme,
      attachment: (ref) => source.notes.attachments.bytes(ref),
      store: async (bytes, ext) =>
        (await source.notes.attachments.addFile(new Uint8Array(bytes), `file.${ext}`)).path,
    };
    void (async () => {
      try {
        const files = await pluginFiles(source, plugin);
        if (!live) return;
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
            openLink: (url) => {
              const target = resolveInAppLink(url, allSourcesRef.current);
              if (target) {
                navigate(target);
                return;
              }
              if (asking.current) return;
              asking.current = true;
              setLink(url);
            },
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
        if (!live) {
          started.dispose();
          return;
        }
        // A thread picked in Comments shows in the viewer: its lines, its element (PEN-297 T8).
        const offShow = panel?.current?.onShowThread(started.showThread);
        dispose = () => {
          offShow?.();
          started.dispose();
        };
        setState(
          started.url
            ? { key, at: 'shown', url: started.url }
            : { key, at: 'failed', why: 'Plugins can’t open here.' },
        );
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
      shownFrame.current = null;
      dispose?.();
      closeOpen?.();
      offGrant?.();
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
  const answered = (open: boolean) => {
    if (open && link) window.open(link, '_blank', 'noopener');
    asking.current = false;
    setLink(null);
  };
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
      {link && (
        <OpenLinkDialog
          name={plugin.manifest.name}
          link={link}
          onCancel={() => answered(false)}
          onOpen={() => answered(true)}
        />
      )}
    </>
  );
}

/** Open Link? (A1820): a plugin's link opens only once you've seen where it goes. */
export function OpenLinkDialog({
  name,
  link,
  onCancel,
  onOpen,
}: {
  readonly name: string;
  readonly link: string;
  readonly onCancel: () => void;
  readonly onOpen: () => void;
}) {
  return (
    <ConfirmDialog
      title="Open Link?"
      testId="plugin-link-dialog"
      dialog="pluginOpenLink"
      onCancel={onCancel}
      onSubmit={onOpen}
    >
      <p>
        <span data-user-text="">{name}</span> wants to open this link in your browser:
      </p>
      <p className="plugin-link" data-user-text="" data-testid="plugin-link">
        {link}
      </p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="plugin.open-link.cancel"
          onClick={onCancel}
          autoFocus
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="plugin.open-link.confirm"
        >
          Open
        </button>
      </div>
    </ConfirmDialog>
  );
}
