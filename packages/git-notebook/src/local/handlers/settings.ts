/** The local MCP server's settings, property schema and tag tools. */
import { type Handler } from './shared';

export const SETTINGS_HANDLERS: Readonly<Record<string, Handler>> = {
  get_settings: (notebook) => ({ data: notebook.settings() }),
  set_settings: (notebook, args) => {
    const set = args['set'] as Record<string, unknown>;
    let base = args['base'] as Record<string, unknown> | undefined;
    if (base === undefined) {
      const now = notebook.settings().settings;
      base = Object.fromEntries(Object.keys(set).map((key) => [key, now[key] ?? null]));
    }
    return { data: notebook.changeSettings({ set, base }) };
  },
  get_property_schema: (notebook) => ({ data: notebook.propertySchema() }),
  set_property_schema: (notebook, args) => ({
    data: notebook.setPropertySchema({
      name: args['name'],
      type: args['type'],
      options: args['options'],
      renames: args['renames'],
    }),
  }),
  rename_tag: (notebook, args) => ({
    data: notebook.renameTag({
      from: args['from'] as string,
      to: args['to'] as string,
      merge: args['merge'] === true,
    }),
  }),
  delete_tag: (notebook, args) => ({ data: notebook.deleteTag({ tag: args['tag'] as string }) }),
  list_properties: (notebook) => ({ data: notebook.listProperties() }),
  rename_property: (notebook, args) => ({
    data: notebook.renameProperty({ from: args['from'], to: args['to'] }),
  }),
  delete_property: (notebook, args) => ({
    data: notebook.deleteProperty({ name: args['name'] }),
  }),
};
