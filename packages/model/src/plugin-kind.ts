/** Plugin kinds (PEN-296 T1), apart from `./item` so `./note` can read them without a cycle. */

/** A plugin kind: `<plugin id>/<kind id>`, e.g. `app.penmoss.pages/page`. */
export type PluginKind = `${string}/${string}`;

/** A plugin id: reverse-domain style, lower case (`app.penmoss.pages`, `io.github.jo.kanban`). */
export const PLUGIN_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
/** A kind's own id inside its plugin. */
export const KIND_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Whether `kind` is a well-formed plugin kind. */
export function isPluginKind(kind: unknown): kind is PluginKind {
  if (typeof kind !== 'string' || kind.length > 120) return false;
  const slash = kind.indexOf('/');
  if (slash < 0 || kind.indexOf('/', slash + 1) >= 0) return false;
  return PLUGIN_ID.test(kind.slice(0, slash)) && KIND_ID.test(kind.slice(slash + 1));
}
