/**
 * Shared frame lifecycle and Open Link? confirmation (PEN-410, A1820) for the three UI plugin
 * frame hosts: item/panel frames (`PluginFrame`), base layout frames (`PluginLayoutView`), and
 * plugin block editors (`BlockEditor`).
 */
import type { FramePlatform } from '@penmoss/plugins/frame';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { GitSource } from '../../sources';
import { webFramePlatform } from './frames';
import { OpenLinkDialog } from './OpenLinkDialog';

type FrameHostState =
  | { readonly at: 'opening' }
  | { readonly at: 'shown'; readonly url: string }
  | { readonly at: 'failed'; readonly why: string };

interface StartedFrameHandle {
  readonly url: string | null;
  readonly dispose: () => void;
}

interface FrameStartContext {
  readonly platform: FramePlatform;
  readonly openLink: (url: string) => void;
  readonly isLive: () => boolean;
  readonly onCleanup: (fn: () => void) => void;
}

interface UseFrameHostOptions {
  /** Changing `key` resets state to `'opening'` and restarts the frame. */
  readonly key: string;
  /** Optional secondary identity token (e.g. an item's Y.Doc) that also restarts the frame. */
  readonly version?: unknown;
  /** False while required inputs (source or grant) are not yet available. */
  readonly enabled?: boolean;
  /** Plugin name shown in the Open Link? confirmation dialog. */
  readonly pluginName: string;
  /** Notebook source when the frame reads or stores attachments. */
  readonly source?: GitSource;
  /** Optional in-app link intercept; return `true` when handled without opening an external tab. */
  readonly resolveInApp?: (url: string) => boolean;
  /** Starts the frame once per `(key, version)` while `enabled` is true. */
  readonly start: (ctx: FrameStartContext) => Promise<StartedFrameHandle | null>;
}

/** Manages async frame startup, disposal, error state, and the single Open Link? confirmation. */
export function useFrameHost({
  key,
  version,
  enabled = true,
  pluginName,
  source,
  resolveInApp,
  start,
}: UseFrameHostOptions): {
  readonly state: FrameHostState;
  readonly linkDialog: ReactNode;
} {
  const [current, setCurrent] = useState<{ readonly key: string; readonly state: FrameHostState }>({
    key,
    state: { at: 'opening' },
  });
  const state: FrameHostState = current.key === key ? current.state : { at: 'opening' };

  // The link a frame asked to open, while Open Link? asks; further links wait for none.
  const [link, setLink] = useState<string | null>(null);
  const asking = useRef(false);

  const latest = useRef({ source, resolveInApp, start });
  useEffect(() => {
    latest.current = { source, resolveInApp, start };
  });

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const cleanups: (() => void)[] = [];
    const onCleanup = (fn: () => void) => {
      if (!live) fn();
      else cleanups.push(fn);
    };
    const openLink = (url: string) => {
      if (latest.current.resolveInApp?.(url)) return;
      if (asking.current) return;
      asking.current = true;
      setLink(url);
    };
    const platform = webFramePlatform(latest.current.source);
    void (async () => {
      try {
        const started = await latest.current.start({
          platform,
          openLink,
          isLive: () => live,
          onCleanup,
        });
        if (!started) return;
        if (!live) {
          started.dispose();
          return;
        }
        cleanups.push(started.dispose);
        setCurrent({
          key,
          state: started.url
            ? { at: 'shown', url: started.url }
            : { at: 'failed', why: 'Plugins can’t open here.' },
        });
      } catch (error) {
        if (live) {
          setCurrent({
            key,
            state: {
              at: 'failed',
              why: error instanceof Error ? error.message : String(error),
            },
          });
        }
      }
    })();
    return () => {
      live = false;
      for (const cleanup of cleanups) cleanup();
    };
  }, [enabled, key, version]);

  const answered = (open: boolean) => {
    if (open && link) window.open(link, '_blank', 'noopener');
    asking.current = false;
    setLink(null);
  };

  const linkDialog = link ? (
    <OpenLinkDialog
      name={pluginName}
      link={link}
      onCancel={() => answered(false)}
      onOpen={() => answered(true)}
    />
  ) : null;

  return { state, linkDialog };
}
