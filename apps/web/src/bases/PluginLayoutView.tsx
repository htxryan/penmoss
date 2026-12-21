/**
 * A plugin's base layout (PEN-376): a Map, or any layout a plugin that's on adds, drawn in the
 * plugin's frame from the view's rows. The frame starts once per view and plugin grant, and
 * gets the rows again whenever they change; it can open one of the view's notes and write its
 * own options' keys of the view, and nothing else.
 */
import type { JsonValue, LayoutState } from '@penmoss/core/bases';
import type { BaseViewManifest, RegisteredPlugin } from '@penmoss/plugins';
import { startBaseViewFrame } from '@penmoss/plugins/frame';
import { useEffect, useRef } from 'react';
import { useSource } from '../sources';
import { pluginFiles, plugins, useFrameHost } from '../plugins';
import { showToast } from '../toasts';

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
  const latest = useRef({ state, onOpenNote, onSettings });
  const changed = useRef<(() => void) | null>(null);
  useEffect(() => {
    latest.current = { state, onOpenNote, onSettings };
    changed.current?.();
  }, [state, onOpenNote, onSettings]);

  const { state: now, linkDialog } = useFrameHost({
    key,
    enabled: Boolean(source && grant),
    pluginName: plugin.manifest.name,
    start: async ({ platform, openLink, isLive, onCleanup }) => {
      if (!source || !grant) return null;
      onCleanup(() => {
        changed.current = null;
      });
      const files = await pluginFiles(source, plugin);
      if (!isLive()) return null;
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
          openLink,
        },
      });
      if (!isLive()) {
        started.dispose();
        return null;
      }
      changed.current = started.changed;
      return started;
    },
  });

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
      {linkDialog}
    </>
  );
}
