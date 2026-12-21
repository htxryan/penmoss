/**
 * Taxonomy RPC handlers (15 ops: properties & tags) for Android's engine page (PEN-413),
 * delegating every operation through `LocalNotebook`.
 */
import { done, refusal, textOf, type OpHandler, type RpcContext } from '../context';

export type TaxonomyOp =
  | 'propertyNames'
  | 'propertySchema'
  | 'setPropertySchema'
  | 'listProperties'
  | 'propertyNotes'
  | 'renameProperty'
  | 'deleteProperty'
  | 'undoPropertyChange'
  | 'addPropertyOptions'
  | 'tags'
  | 'renameTag'
  | 'changeTags'
  | 'undoTagChange'
  | 'setTagDescription'
  | 'tagNotes';

export function createTaxonomyHandlers(ctx: RpcContext): Record<TaxonomyOp, OpHandler> {
  return {
    propertyNames: () => done(ctx.notebook.propertyNames()),
    propertySchema: () => done(ctx.notebook.propertySchema()),
    setPropertySchema: async (args) =>
      done(
        await ctx.write(() =>
          ctx.notebook.setPropertySchema({
            name: args['name'],
            // Kotlin leaves a null out (explicitNulls = false): no `type` takes it away.
            type: args['type'] ?? null,
            options: args['options'],
            renames: args['renames'],
          }),
        ),
      ),
    listProperties: () => done(ctx.notebook.listProperties()),
    propertyNotes: (args) => done(ctx.notebook.propertyNotes({ name: args['name'] })),
    renameProperty: async (args) =>
      done(
        await ctx.write(() => ctx.notebook.renameProperty({ from: args['from'], to: args['to'] })),
      ),
    deleteProperty: async (args) =>
      done(await ctx.write(() => ctx.notebook.deleteProperty({ name: args['name'] }))),
    undoPropertyChange: async (args) =>
      done(await ctx.write(() => ctx.notebook.undoPropertyChange(textOf(args['undo'])))),
    addPropertyOptions: async (args) => {
      const values = Array.isArray(args['values'])
        ? (args['values'] as unknown[]).filter((each): each is string => typeof each === 'string')
        : [];
      const name = textOf(args['name']);
      return done(await ctx.write(() => ctx.notebook.addPropertyOptions(name, values)));
    },
    tags: () => done(ctx.notebook.tags()),
    renameTag: async (args) =>
      done(
        await ctx.write(() =>
          ctx.notebook.renameTag({
            from: textOf(args['from']),
            to: textOf(args['to']),
            merge: true,
          }),
        ),
      ),
    changeTags: async (args) => {
      const raw = Array.isArray(args['changes']) ? (args['changes'] as unknown[]) : [];
      const changes = raw.map((each) => {
        const change = (typeof each === 'object' && each !== null ? each : {}) as Record<
          string,
          unknown
        >;
        return {
          from: textOf(change['from']),
          // Kotlin leaves a null out (explicitNulls = false): no `to` deletes.
          to: typeof change['to'] === 'string' ? change['to'] : null,
        };
      });
      if (changes.length === 0) return refusal('invalid_request', 'No tag changes');
      return done(await ctx.write(() => ctx.notebook.changeTags(changes)));
    },
    undoTagChange: async (args) =>
      done(await ctx.write(() => ctx.notebook.undoTagChange(textOf(args['undo'])))),
    setTagDescription: async (args) => {
      const tag = textOf(args['tag']);
      const description = typeof args['description'] === 'string' ? args['description'] : '';
      return done(await ctx.write(() => ctx.notebook.setTagDescription(tag, description)));
    },
    tagNotes: async (args) => {
      const ids = Array.isArray(args['ids'])
        ? args['ids'].filter((each): each is string => typeof each === 'string')
        : [];
      const tag = textOf(args['tag']);
      const add = args['add'] !== false;
      return done(await ctx.write(() => ctx.notebook.tagNotes(ids, tag, add)));
    },
  };
}
