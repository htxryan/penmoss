/**
 * Base RPC handlers (14 ops) for Android's engine page (PEN-413), delegating every query and
 * mutation through `LocalNotebook`.
 */
import { parseGuidedChoice, parseGuidedSource } from '@penmoss/core/bases';
import type { PropertyValue } from '@penmoss/core/properties';
import type { LocalNotebook } from '@penmoss/git-notebook/local';
import { phoneThreadsFrom } from '../../../comments-view';
import {
  done,
  noteIdOf,
  refusal,
  textOf,
  type Body,
  type OpHandler,
  type RpcContext,
} from '../context';

export type BasesOp =
  | 'createBase'
  | 'guideNewBase'
  | 'queryBase'
  | 'baseScreen'
  | 'baseEmbed'
  | 'baseLayout'
  | 'changeBase'
  | 'baseThreads'
  | 'changeBaseComments'
  | 'checkBaseFormula'
  | 'exportBase'
  | 'newNoteInBase'
  | 'moveBaseCard'
  | 'setBaseCell';

export function createBaseHandlers(ctx: RpcContext): Record<BasesOp, OpHandler> {
  return {
    createBase: async (args) => {
      const folderId = args['folderId'] ?? null;
      if (folderId !== null && typeof folderId !== 'string') {
        return refusal('invalid_request', 'folderId must be a folder id or null');
      }
      const guided = args['choice'] === undefined ? undefined : parseGuidedChoice(args['choice']);
      if (guided === null) return refusal('invalid_request', 'choice is not a base choice');
      const title = typeof args['title'] === 'string' ? args['title'] : undefined;
      return done({
        id: await ctx.write(() =>
          ctx.notebook.createBase({
            folderId,
            ...(guided ? { guided } : {}),
            ...(title !== undefined ? { title } : {}),
          }),
        ),
      });
    },

    guideNewBase: (args) => {
      const source = parseGuidedSource(args['source']);
      if (!source) return refusal('invalid_request', 'source is not a base source');
      const choice = args['choice'] === undefined ? undefined : parseGuidedChoice(args['choice']);
      if (choice === null) return refusal('invalid_request', 'choice is not a base choice');
      return done(ctx.notebook.guideNewBase(source, choice));
    },

    queryBase: (args) => {
      const view = textOf(args['view']);
      const thisId = textOf(args['thisId']);
      const offset = args['offset'];
      const limit = args['limit'];
      return done(
        ctx.notebook.queryBase({
          id: noteIdOf(args),
          ...(view ? { view } : {}),
          ...(thisId ? { thisId } : {}),
          ...(typeof offset === 'number' ? { offset } : {}),
          ...(typeof limit === 'number' ? { limit } : {}),
        }),
      );
    },

    baseScreen: (args) => {
      const view = textOf(args['view']);
      const offset = args['offset'];
      const limit = args['limit'];
      return done(
        ctx.notebook.baseScreen({
          id: noteIdOf(args),
          ...(view ? { view } : {}),
          ...(typeof offset === 'number' ? { offset } : {}),
          ...(typeof limit === 'number' ? { limit } : {}),
        }),
      );
    },

    baseEmbed: (args) => {
      const view = args['view'];
      const thisId = args['thisId'];
      const layouts = args['layouts'];
      return done(
        ctx.notebook.baseEmbed({
          ...(typeof args['target'] === 'string' ? { target: args['target'] } : {}),
          ...(typeof args['yaml'] === 'string' ? { yaml: args['yaml'] } : {}),
          view: typeof view === 'string' ? view : null,
          thisId: typeof thisId === 'string' ? thisId : null,
          ...(layouts && typeof layouts === 'object'
            ? {
                layouts: layouts as Readonly<
                  Record<string, readonly { readonly key: string; readonly type: string }[]>
                >,
              }
            : {}),
        }),
      );
    },

    baseLayout: (args) => {
      const view = textOf(args['view']);
      const options = Array.isArray(args['options'])
        ? (args['options'] as unknown[]).flatMap((each) =>
            each &&
            typeof each === 'object' &&
            typeof (each as Body)['key'] === 'string' &&
            typeof (each as Body)['type'] === 'string'
              ? [{ key: (each as Body)['key'] as string, type: (each as Body)['type'] as string }]
              : [],
          )
        : [];
      return done(
        ctx.notebook.baseLayout({ id: noteIdOf(args), ...(view ? { view } : {}), options }),
      );
    },

    changeBase: async (args) => {
      const change = args['change'];
      if (!change || typeof change !== 'object' || typeof (change as Body)['op'] !== 'string') {
        return refusal('invalid_request', 'change must be a base change');
      }
      const id = noteIdOf(args);
      return done(
        await ctx.write(() =>
          ctx.notebook.changeBase(id, change as Parameters<LocalNotebook['changeBase']>[1]),
        ),
      );
    },

    baseThreads: (args) => done(phoneThreadsFrom(ctx.notebook.orderedThreads(noteIdOf(args)))),

    changeBaseComments: async (args) => {
      const change = args['change'];
      if (!change || typeof change !== 'object' || typeof (change as Body)['op'] !== 'string') {
        return refusal('invalid_request', 'change must be a comment change');
      }
      const id = noteIdOf(args);
      await ctx.write(() =>
        ctx.notebook.changeComments(id, change as Parameters<LocalNotebook['changeComments']>[1]),
      );
      return done(phoneThreadsFrom(ctx.notebook.orderedThreads(id)));
    },

    checkBaseFormula: (args) => {
      const view = textOf(args['view']);
      return done(
        ctx.notebook.checkBaseFormula({
          id: noteIdOf(args),
          ...(view ? { view } : {}),
          name: textOf(args['name']),
          expression: textOf(args['expression']),
        }),
      );
    },

    exportBase: (args) => {
      const view = textOf(args['view']);
      return done(
        ctx.notebook.exportBase({
          id: noteIdOf(args),
          ...(view ? { view } : {}),
          format: args['format'] === 'csv' ? 'csv' : 'markdown',
        }),
      );
    },

    newNoteInBase: async (args) => {
      const view = textOf(args['view']);
      const id = noteIdOf(args);
      const lane = 'lane' in args ? (args['lane'] as PropertyValue) : undefined;
      return done(
        await ctx.write(() =>
          ctx.notebook.newNoteInBase({
            id,
            ...(view ? { view } : {}),
            ...(lane !== undefined ? { lane } : {}),
          }),
        ),
      );
    },

    moveBaseCard: async (args) => {
      const view = textOf(args['view']);
      const id = noteIdOf(args);
      const note = noteIdOf({ id: args['note'] });
      return done(
        await ctx.write(() =>
          ctx.notebook.moveBaseCard({
            id,
            ...(view ? { view } : {}),
            note,
            lane: (args['lane'] ?? null) as PropertyValue,
          }),
        ),
      );
    },

    setBaseCell: async (args) => {
      const note = noteIdOf({ id: args['note'] });
      const name = textOf(args['name']);
      if (!name) return refusal('invalid_request', 'name must be a property name');
      return done(
        await ctx.write(() =>
          ctx.notebook.setBaseCell({
            note,
            name,
            value: (args['value'] ?? null) as PropertyValue | null,
          }),
        ),
      );
    },
  };
}
