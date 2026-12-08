/**
 * New <Kind>… (PEN-296 T2): an item of a plug-in's kind, made in a folder (null: the top level)
 * from the kind's first start, registered there and opened. Pages' starts ship with the app; a
 * notebook plug-in's come from its own templates (T9), and an item without one starts empty.
 */
import { SHIPPED_TEMPLATES, type KindManifest } from '@penmoss/plugins';
import type { PluginKind } from '@penmoss/model/item';
import { navigate, notePath } from '../router';
import type { Workspace } from '../workspace/service';
import type { Notes } from '../notes/service';

export function newItem(
  notes: Notes,
  workspace: Workspace,
  folderId: string | null,
  pluginId: string,
  kind: KindManifest,
  options: { readonly title?: string; readonly template?: string; readonly open?: boolean } = {},
): string {
  const key: PluginKind = `${pluginId}/${kind.id}`;
  const starts = SHIPPED_TEMPLATES[key] ?? [];
  const start = starts.find((each) => each.id === options.template) ?? starts[0];
  const id = notes.create(new Date(), {
    title: options.title ?? '',
    item: { kind: key, ext: kind.extension, files: start?.files ?? {} },
  });
  workspace.registerNote(id, folderId);
  if (options.open !== false) navigate(notePath(id));
  return id;
}
