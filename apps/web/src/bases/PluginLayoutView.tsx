/**
 * A plugin's base layout (PEN-376): a Map, or any layout a plugin that's on adds, drawn in the
 * plugin's frame from the view's rows. The frame starts once per view and plugin grant, and
 * gets the rows again whenever they change; it can open one of the view's notes and write its
 * own options' keys of the view, and nothing else.
 */
import type { JsonValue, LayoutState } from '@penmoss/core/bases';
import type { BaseViewManifest, RegisteredPlugin } from '@penmoss/plugins';
import { startBaseViewFrame, type FramePlatform } from '@penmoss/plugins/frame';
import { useEffect, useRef, useState } from 'react';
import { useSource } from '../sources/hooks';
import { plugins } from '../plugins/service';
import { frameHost, frameTheme, signFrame } from '../plugins/frame/frames';
import { pluginFiles } from '../plugins/frame/bundle';
import { OpenLinkDialog } from '../plugins/frame/PluginFrame';
import { showToast } from '../toasts/toasts';

type Shown =
  | { readonly at: 'opening' }
  | { readonly at: 'shown'; readonly url: string }
  | { readonly at: 'failed'; readonly why: string };

export function PluginLayoutView({
  plugin,
  layout,
  state,
  onOpenNote,
  onSettings,
}: {
  readonly plugin: RegisteredPlugin;
  readonly layout: BaseViewManifest;
  /** The view's rows and settings, worked out again as notes change. */
  readonly state: LayoutState;
  readonly onOpenNote: (id: string, where: 'here' | 'tab') => void;
  /** Writes the view's keys; absent where the view's settings can't change (an embed). */
  readonly onSettings?: (settings: Readonly<Record<string, JsonValue>>) => void;
}) {
  const source = useSource();
  const grant = source ? plugins.grantOf(source.id, plugin.id) : null;
  const key = JSON.stringify([source?.id, plugin.id, layout.type, state.view.id, grant]);
  const [shown, setShown] = useState<{ key: string; shown: Shown }>({
    key,
    shown: { at: 'opening' },
  });
  const now: Shown = shown.key === key ? shown.shown : { at: 'opening' };
  const [link, setLink] = useState<string | null>(null);
  const asking = useRef(false);
  const latest = useRef({ state, onOpenNote, onSettings });
  const changed = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = { state, onOpenNote, onSettings };
    changed.current?.();
  }, [state, onOpenNote, onSettings]);

  useEffect(() => {
    if (!source || !grant) return;
    let live = true;
    let dispose: (() => void) | null = null;
    const platform: FramePlatform = {
      host: frameHost,
      sign: signFrame,
      theme: frameTheme,
      attachment: () => Promise.resolve(null),
    };
    void (async () => {
      try {
        const files = await pluginFiles(source, plugin);
        if (!live) return;
        const started = await startBaseViewFrame({
          platform,
          plugin: { id: plugin.id, name: plugin.manifest.name },
          grant,
          ...files,
          manifest: layout,
          state: () => latest.current.state,
          actions: {
            openNote: (id, where) => latest.current.onOpenNote(id, where),
            setSettings: (settings) => latest.current.onSettings?.(settings),
          },
          ui: {
            toast: (text, tone) => showToast({ text, tone }),
            openNote: (id) => latest.current.onOpenNote(id, 'here'),
            openLink: (url) => {
              if (asking.current) return;
              asking.current = true;
              setLink(url);
            },
          },
        });
        if (!live) {
          started.dispose();
          return;
        }
        dispose = started.dispose;
        changed.current = started.changed;
        setShown({
          key,
          shown: started.url
            ? { at: 'shown', url: started.url }
            : { at: 'failed', why: 'Plugins can’t open here.' },
        });
      } catch (error) {
        if (live)
          setShown({
            key,
            shown: { at: 'failed', why: error instanceof Error ? error.message : String(error) },
          });
      }
    })();
    return () => {
      live = false;
      changed.current = null;
      dispose?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names what it depends on.
  }, [key]);

  if (now.at === 'failed') {
    return (
      <p className="bx-empty plugin-frame-problem" role="alert" data-testid="base-layout-problem">
        {plugin.manifest.name} couldn’t show this view: {now.why}
      </p>
    );
  }
  if (now.at === 'opening') {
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
        className="plugin-frame bx-layoutframe"
        sandbox="allow-scripts allow-forms"
        src={now.url}
        title={`${state.view.name}, ${layout.name}`}
        data-testid="base-layout-frame"
        data-plugin={plugin.id}
        data-layout={layout.type}
      />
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
