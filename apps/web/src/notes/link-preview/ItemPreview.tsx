/**
 * What the link preview (PEN-369) draws for a page or another plugin item (Ryan, 18 Dec 2026):
 * the item in its plugin's viewer, in its sandboxed frame, as its own page shows it.
 */
import { displayTitle } from '@penmoss/core/titles';
import { readTitle } from '@penmoss/model/note';
import { useEffect, useState } from 'react';
import { PluginFrame } from '../../plugins/frame/PluginFrame';
import { usePluginRegistry } from '../../plugins/use-plugins';
import { SourceContext } from '../../sources/hooks';
import type { Source } from '../../sources/registry';
import type { OpenNote } from '../open-note';
import '../../plugins/plugins.css';

/** Opens the item's document while the preview shows; null until it is ready. */
function useOpenItem(source: Source, id: string): OpenNote | null {
  const [open, setOpen] = useState<OpenNote | null>(null);
  useEffect(() => {
    const note = source.notes.openNote(id);
    let live = true;
    void note.ready.then(() => {
      if (live) setOpen(note);
    });
    return () => {
      live = false;
      setOpen(null);
      note.close();
    };
  }, [source, id]);
  return open;
}

/** A page (or another plugin item) in its plugin's viewer, at its first view that fits. */
export function PagePreview({
  source,
  itemId,
  kind,
}: {
  readonly source: Source;
  readonly itemId: string;
  readonly kind: string;
}) {
  return (
    <SourceContext.Provider value={source}>
      <PageFrame source={source} itemId={itemId} kind={kind} />
    </SourceContext.Provider>
  );
}

function PageFrame({
  source,
  itemId,
  kind,
}: {
  readonly source: Source;
  readonly itemId: string;
  readonly kind: string;
}) {
  const registry = usePluginRegistry(source.id);
  const info = registry.kind(kind);
  const plugin = info ? registry.get(info.pluginId) : undefined;
  const open = useOpenItem(source, itemId);
  if (!info || !plugin || !info.manifest) return null;
  if (!info.on) {
    return <p className="pm-link-preview-note">{plugin.manifest.name} is off: Open shows it.</p>;
  }
  if (!open) return null;
  const title = readTitle(open.replica.doc);
  const view = info.manifest.views?.find((each) => !each.wide)?.id;
  return (
    <div className="pm-link-preview-page" data-testid="link-preview-page">
      <PluginFrame
        plugin={plugin}
        entry={info.manifest.viewer}
        item={{ id: itemId, kind, title, doc: open.replica.doc }}
        title={displayTitle(title)}
        testId="link-preview-frame"
        {...(view ? { view } : {})}
      />
    </div>
  );
}
