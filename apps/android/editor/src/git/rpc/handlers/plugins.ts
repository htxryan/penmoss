/**
 * Plugin & plugin-item RPC handlers (11 ops) for Android's engine page (PEN-413).
 */
import { LocalError } from '@penmoss/git-notebook/local';
import { type UnpackedPlugin, unpackPlugin } from '@penmoss/git-notebook/plugin-archive';
import {
  describeRegistry,
  foldersToCopy,
  installClash,
  originVersion,
  pageBaseOf,
  parseOrigin,
  parseStates,
  pluginAdds,
  pluginAsks,
  PluginRegistry,
  SHIPPED,
  SHIPPED_TEMPLATES,
  templateFiles,
  type NotebookPluginSource,
  type PluginOrigin,
} from '@penmoss/plugins';
import { fromBase64, toBase64 } from 'lib0/buffer';
import {
  done,
  refusal,
  targetOf,
  textOf,
  type Body,
  type NotebookAnswer,
  type OpHandler,
  type RpcContext,
} from '../context';

export type PluginsOp =
  | 'createItem'
  | 'renameItem'
  | 'plugins'
  | 'pluginPreview'
  | 'installPlugin'
  | 'pluginBundle'
  | 'pluginSources'
  | 'pluginFoldersToCopy'
  | 'putPluginFolder'
  | 'removePlugin'
  | 'pageData';

/** A page's title for a base row: its file's name, as the base's own title column shows it. */
function rowTitle(path: string): string {
  return (path.split('/').pop() ?? '').replace(/\.[^.]+$/, '');
}

export function createPluginHandlers(ctx: RpcContext): Record<PluginsOp, OpHandler> {
  /** Last previewed GitHub plugin archive, kept so `installPlugin` can reference it by token. */
  let staged: {
    readonly token: string;
    readonly plugin: UnpackedPlugin;
    readonly origin: PluginOrigin;
  } | null = null;
  let stagedCount = 0;

  const previewOrInstall = async (
    install: boolean,
    args: Body,
    bytes: Uint8Array | null,
  ): Promise<NotebookAnswer> => {
    let plugin: UnpackedPlugin;
    let origin: PluginOrigin;
    const tokenArg = args['staged'];
    if (install && typeof tokenArg === 'string') {
      if (staged?.token !== tokenArg) {
        return refusal('plugin_preview_gone', 'This preview is no longer here');
      }
      ({ plugin, origin } = staged);
    } else {
      const kind = args['kind'];
      const parsed = parseOrigin(typeof args['origin'] === 'string' ? args['origin'] : null);
      if (!bytes || (kind !== 'zip' && kind !== 'tar.gz') || !parsed) {
        return refusal('invalid_request', 'the archive, kind and origin are needed');
      }
      const unpacked = await unpackPlugin({ kind, bytes }, parsed);
      if (!unpacked.ok) return refusal(unpacked.error.reason, unpacked.error.message);
      plugin = unpacked.value;
      origin = parsed;
    }
    const states = parseStates(typeof args['states'] === 'string' ? args['states'] : null);
    const there = new PluginRegistry(SHIPPED, await ctx.engine.notebookPlugins(), states).get(
      plugin.manifest.id,
    );
    const clash = installClash(there, origin);
    if (clash) return refusal('plugin_clash', clash);
    const folder = there?.folder ?? plugin.manifest.id;
    if (install) {
      try {
        await ctx.engine.setPluginFolder(folder, plugin.files);
      } catch (error) {
        return refusal(
          'plugin_not_installed',
          error instanceof Error ? error.message : String(error),
        );
      }
      staged = null;
      return done({ id: plugin.manifest.id, folder });
    }
    const token = `${Date.now().toString(36)}-${++stagedCount}`;
    staged = { token, plugin, origin };
    const registered = {
      id: plugin.manifest.id,
      manifest: plugin.manifest,
      shipped: false,
      status: 'off' as const,
    };
    const asks = pluginAsks(registered);
    const before = there ? new Set(pluginAsks(there)) : null;
    return done({
      id: plugin.manifest.id,
      name: plugin.manifest.name,
      author: plugin.manifest.author,
      description: plugin.manifest.description,
      version: originVersion(origin),
      repo: origin.repo,
      adds: pluginAdds(registered),
      asks,
      more: before ? asks.filter((ask) => !before.has(ask)) : [],
      bytes: plugin.bytes,
      update: there !== undefined,
      staged: token,
    });
  };

  const pageData = async (method: string, raw: unknown): Promise<unknown> => {
    const params = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const text = (name: string): string => {
      const value = params[name];
      if (typeof value !== 'string' || value.length === 0 || value.length > 200) {
        throw new LocalError(400, 'invalid_request', `${name} must be text`);
      }
      return value;
    };
    switch (method) {
      case 'bases.query': {
        const view = typeof params['view'] === 'string' ? params['view'] : undefined;
        const json = ctx.notebook.queryBase({ id: text('base'), ...(view ? { view } : {}) });
        return pageBaseOf({
          ...json,
          rows: json.rows.map((row) => ({ ...row, title: rowTitle(row.path) })),
        });
      }
      case 'notes.search': {
        const limit = typeof params['limit'] === 'number' ? params['limit'] : 20;
        const answer = await ctx.notebook.search({
          q: text('query'),
          mode: 'full-text',
          limit: Math.min(50, Math.max(1, Math.floor(limit))),
        });
        return answer.results.map((hit) => ({
          id: hit.id,
          title: hit.title,
          excerpt: hit.description ?? hit.snippet,
        }));
      }
      case 'notes.read': {
        const note = ctx.notebook.content(text('id'));
        return { id: note.id, title: note.title, tags: note.tags, markdown: note.markdown };
      }
      case 'tags.list':
        return ctx.notebook.tags().tags.map((tag) => ({ tag: tag.name, count: tag.notes }));
      default:
        throw new LocalError(400, 'invalid_request', `Pages can't ask for ${method}`);
    }
  };

  return {
    createItem: async (args) => {
      const folderId = args['folderId'] ?? null;
      const kind = args['kind'];
      const ext = args['ext'];
      if (folderId !== null && typeof folderId !== 'string') {
        return refusal('invalid_request', 'folderId must be a folder id or null');
      }
      if (typeof kind !== 'string' || typeof ext !== 'string') {
        return refusal('invalid_request', 'kind and ext must be strings');
      }
      const start = (SHIPPED_TEMPLATES[kind] ?? [])[0];
      const title = typeof args['title'] === 'string' ? args['title'] : undefined;
      const describe = typeof args['describe'] === 'string' ? args['describe'] : undefined;
      const target = targetOf(args['target']);
      if (args['target'] !== undefined && args['target'] !== null && !target) {
        return refusal('invalid_request', 'target must be a session to send to');
      }
      return done({
        id: await ctx.write(() =>
          ctx.notebook.createItem({
            folderId,
            kind,
            ext,
            files: start ? templateFiles(start) : {},
            ...(title !== undefined ? { title } : {}),
            ...(describe ? { describe: { body: describe, ...(target ? { target } : {}) } } : {}),
          }),
        ),
      });
    },

    renameItem: async (args) => {
      const id = args['id'];
      const title = args['title'];
      if (typeof id !== 'string' || typeof title !== 'string') {
        return refusal('invalid_request', 'id and title must be strings');
      }
      await ctx.write(() => ctx.notebook.renameItem(id, title));
      return done({});
    },

    plugins: async (args) => {
      const states = parseStates(typeof args['states'] === 'string' ? args['states'] : null);
      const registry = new PluginRegistry(SHIPPED, await ctx.engine.notebookPlugins(), states);
      return done(describeRegistry(registry));
    },

    pluginPreview: (args, bytes) => previewOrInstall(false, args, bytes),
    installPlugin: (args, bytes) => previewOrInstall(true, args, bytes),

    pluginBundle: async (args) => {
      const folder = args['folder'];
      if (typeof folder !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(folder)) {
        return refusal('invalid_request', 'folder must be a plugin folder');
      }
      const files = await ctx.engine.pluginBundle(folder);
      return done({ files: [...files].map(([path, fileBytes]) => [path, toBase64(fileBytes)]) });
    },

    pluginSources: async () => done({ sources: await ctx.engine.notebookPlugins() }),

    pluginFoldersToCopy: async (args) => {
      const from = Array.isArray(args['sources'])
        ? args['sources'].filter(
            (each): each is NotebookPluginSource =>
              !!each &&
              typeof each === 'object' &&
              typeof (each as NotebookPluginSource).folder === 'string' &&
              (typeof (each as NotebookPluginSource).manifest === 'string' ||
                (each as NotebookPluginSource).manifest === null),
          )
        : [];
      return done({ folders: foldersToCopy(from, await ctx.engine.notebookPlugins()) });
    },

    putPluginFolder: async (args) => {
      const folder = args['folder'];
      const files = args['files'];
      if (typeof folder !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(folder)) {
        return refusal('invalid_request', 'folder must be a plugin folder');
      }
      if (!Array.isArray(files)) return refusal('invalid_request', 'files must be a list');
      const map = new Map<string, Uint8Array>();
      for (const each of files) {
        if (!Array.isArray(each) || typeof each[0] !== 'string' || typeof each[1] !== 'string') {
          return refusal('invalid_request', 'each file is [path, base64]');
        }
        map.set(each[0], fromBase64(each[1]));
      }
      try {
        await ctx.engine.setPluginFolder(folder, map);
      } catch (error) {
        return refusal('plugin_not_copied', error instanceof Error ? error.message : String(error));
      }
      return done({});
    },

    removePlugin: async (args) => {
      const folder = args['folder'];
      if (typeof folder !== 'string') return refusal('invalid_request', 'folder must be a string');
      try {
        await ctx.engine.setPluginFolder(folder, null);
      } catch (error) {
        return refusal(
          'plugin_not_removed',
          error instanceof Error ? error.message : String(error),
        );
      }
      return done({});
    },

    pageData: async (args) => done(await pageData(textOf(args['method']), args['params'])),
  };
}
