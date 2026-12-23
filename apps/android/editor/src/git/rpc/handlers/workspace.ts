/**
 * Workspace, search, graph, tasks, transfers, settings, and agent sessions RPC handlers (12 ops)
 * for Android's engine page (PEN-413).
 */
import { isNotebookSetting } from '@penmoss/core/settings';
import { bundleFromJson, bundleToJson } from '@penmoss/git-notebook/local';
import { isActive, offeredSessions, readAgentSessions } from '@penmoss/model/agent-sessions';
import { deviceSettings, writeSetting } from '@penmoss/model/workspace';
import { MAX_COLOUR_GROUPS } from '@penmoss/ui/graph/model';
import {
  FOLDER_ID,
  done,
  noteIdOf,
  refusal,
  textOf,
  transferItems,
  type OpHandler,
  type RpcContext,
} from '../context';

export type WorkspaceOp =
  | 'searchNotes'
  | 'graphExtras'
  | 'graphMatches'
  | 'listTasks'
  | 'toggleTask'
  | 'transferBundle'
  | 'transferTake'
  | 'transferRemove'
  | 'putSettings'
  | 'deviceSettings'
  | 'changeDeviceSettings'
  | 'agentSessions';

const DEVICE_SETTINGS_PER_CHANGE = 50;
const SETTING_KEY = /^[A-Za-z0-9._-]{1,200}$/;

export function createWorkspaceHandlers(ctx: RpcContext): Record<WorkspaceOp, OpHandler> {
  return {
    searchNotes: async (args) => {
      const tag = textOf(args['tag']);
      const folderId = textOf(args['folderId']);
      const after = args['after'];
      const limit = args['limit'];
      return done(
        await ctx.notebook.search({
          q: textOf(args['q']),
          mode: 'full-text',
          typing: true,
          ...(tag ? { tag } : {}),
          ...(folderId ? { folderId } : {}),
          ...(typeof after === 'number' ? { after } : {}),
          ...(typeof limit === 'number' ? { limit } : {}),
          ...(args['matchCase'] === true ? { matchCase: true } : {}),
        }),
      );
    },

    graphExtras: () => done(ctx.notebook.graphExtras()),

    graphMatches: async (args) => {
      const queries = Array.isArray(args['queries'])
        ? (args['queries'] as unknown[]).filter((q): q is string => typeof q === 'string')
        : [];
      const ids: string[][] = [];
      for (const q of queries.slice(0, 1 + MAX_COLOUR_GROUPS)) {
        ids.push(
          q.trim()
            ? (
                await ctx.notebook.search({ q, mode: 'full-text', every: true, typing: true })
              ).results.map((result) => result.id)
            : [],
        );
      }
      return done({ ids });
    },

    listTasks: (args) => {
      const rawStatus = textOf(args['status']);
      const status =
        rawStatus === 'completed' || rawStatus === 'all' ? rawStatus : ('open' as const);
      const query = typeof args['query'] === 'string' ? args['query'] : undefined;
      const limit = typeof args['limit'] === 'number' ? args['limit'] : undefined;
      return done(
        ctx.notebook.listTasks({
          status,
          ...(query !== undefined ? { query } : {}),
          ...(limit !== undefined ? { limit } : {}),
        }),
      );
    },

    toggleTask: async (args) => {
      const id = noteIdOf(args);
      const index = typeof args['index'] === 'number' ? args['index'] : -1;
      const checked = typeof args['checked'] === 'boolean' ? args['checked'] : undefined;
      const expectedText =
        typeof args['expectedText'] === 'string' ? args['expectedText'] : undefined;
      return done(
        await ctx.write(() =>
          ctx.notebook.toggleTask(id, {
            index,
            ...(checked !== undefined ? { checked } : {}),
            ...(expectedText !== undefined ? { expectedText } : {}),
          }),
        ),
      );
    },

    transferBundle: async (args) => {
      const items = transferItems(args);
      const bundle = await ctx.engine.exclusive(() => ctx.notebook.transferBundle(items));
      return done({ bundle: bundleToJson(bundle) });
    },

    transferTake: async (args) => {
      const bundle = bundleFromJson(args['bundle']);
      const folderId = args['folderId'] ?? null;
      if (folderId !== null && (typeof folderId !== 'string' || !FOLDER_ID.test(folderId))) {
        return refusal('invalid_request', 'folderId must be a folder id or null');
      }
      return done(
        await ctx.write(() =>
          ctx.notebook.takeBundle(bundle, folderId, {
            tags: args['tags'] !== false,
            moved: args['moved'] === true,
          }),
        ),
      );
    },

    transferRemove: async (args) => {
      const items = transferItems(args);
      return done(await ctx.write(() => ctx.notebook.removeTransferred(items)));
    },

    putSettings: async (args) => done(await ctx.write(() => ctx.notebook.changeSettings(args))),

    deviceSettings: () => done({ device: deviceSettings(ctx.workspace) }),

    changeDeviceSettings: async (args) => {
      const set = args['set'];
      if (typeof set !== 'object' || set === null || Array.isArray(set)) {
        return refusal('invalid_request', 'Expected { set }');
      }
      const entries = Object.entries(set as Record<string, unknown>);
      if (entries.length === 0) return refusal('invalid_request', 'set names no setting');
      if (entries.length > DEVICE_SETTINGS_PER_CHANGE) {
        return refusal('invalid_request', `At most ${DEVICE_SETTINGS_PER_CHANGE} settings at once`);
      }
      for (const [key] of entries) {
        if (!SETTING_KEY.test(key)) return refusal('invalid_request', `Not a setting: ${key}`);
        if (isNotebookSetting(key)) {
          return refusal('setting_not_allowed', `${key} is the notebook's own setting`);
        }
      }
      const live = deviceSettings(ctx.workspace);
      const writes = entries.filter(
        ([key, value]) => JSON.stringify(live[key] ?? null) !== JSON.stringify(value ?? null),
      );
      if (writes.length > 0) {
        await ctx.write(() => {
          ctx.workspace.transact(() => {
            for (const [key, value] of writes) {
              writeSetting(ctx.workspace, key, value === null ? undefined : value);
            }
          });
        });
      }
      return done({ device: deviceSettings(ctx.workspace), changed: writes.length > 0 });
    },

    agentSessions: () => {
      const now = ctx.hooks.now();
      const offered = offeredSessions(ctx.workspace, now);
      const keys = new Set(offered.map((each) => each.key));
      const rest = readAgentSessions(ctx.workspace).filter((each) => !keys.has(each.key));
      return done({
        now,
        synced: ctx.hooks.synced?.() ?? false,
        sessions: [...offered, ...rest].map((each) => ({
          key: each.key,
          writer: each.writer,
          label: each.label,
          name: each.name,
          host: each.host,
          startedAt: each.startedAt,
          lastSeen: each.lastSeen,
          active: isActive(each, now),
          offered: keys.has(each.key),
        })),
      });
    },
  };
}
