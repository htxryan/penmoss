/** What a plugin kind's tools do (PEN-296 T5): an item's files, read and changed. */
import { LocalError } from '../notebook';
import type { KindTool } from '../tools/kinds';
import { toBase64 } from '@penmoss/core/base64';
import { referenceScanText } from './reference-scan';
import { iso, type Handler } from './shared';

/** How much text read_<kind> gives whole before it lists the files and asks for one. */
const MAX_READ_TEXT = 60_000;

/** The first files of a new item, checked: text by path. */
function firstFiles(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new LocalError(400, 'invalid_request', 'files is an object of paths to their text');
  }
  const out: Record<string, string> = {};
  for (const [path, text] of Object.entries(value as Record<string, unknown>)) {
    if (typeof text !== 'string') {
      throw new LocalError(400, 'invalid_request', `files["${path}"] must be the file's text`);
    }
    out[path] = text;
  }
  return out;
}

/** A write's baseVersion (PEN-335), or null when it gave none. */
function baseOf(args: Record<string, unknown>): number | null {
  const base = args['baseVersion'];
  return typeof base === 'number' && Number.isInteger(base) ? base : null;
}

/** write_<kind>_files' files, checked: text or null by path. */
function changedFiles(value: unknown): Record<string, string | null> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalError(400, 'invalid_request', 'files is an object of paths to text or null');
  }
  const out: Record<string, string | null> = {};
  for (const [path, text] of Object.entries(value as Record<string, unknown>)) {
    if (text !== null && typeof text !== 'string') {
      throw new LocalError(
        400,
        'invalid_request',
        `files["${path}"] must be text, or null to delete it`,
      );
    }
    out[path] = text;
  }
  return out;
}

/** The handler of one kind's tool. */
export function kindHandler(tool: KindTool): Handler {
  const { kind, ext } = tool.kindSpec;
  switch (tool.action) {
    case 'create':
      return (notebook, args) => {
        const id = notebook.createItem({
          folderId: (args['folderId'] as string | null | undefined) ?? null,
          kind,
          ext,
          title: args['title'] as string,
          files: firstFiles(args['files']),
        });
        const item = notebook.readItem(id, kind);
        return {
          data: {
            id,
            shortId: notebook.refNamer()(id),
            title: item.title,
            kind,
            folderId: item.folderId,
            files: item.files.map((file) => file.path),
          },
        };
      };
    case 'read':
      return (notebook, args) => {
        const id = args['id'] as string;
        const path = args['path'] as string | undefined;
        if (path !== undefined) {
          const text = notebook.readItemFile(id, kind, path);
          const item = notebook.readItem(id, kind);
          return {
            data: {
              id,
              path,
              text,
              updatedAt: iso(item.updatedAt),
              baseVersion: item.baseVersion,
            },
          };
        }
        const item = notebook.readItem(id, kind);
        const textBytes = item.files.reduce(
          (sum, file) => sum + (file.kind === 'text' ? file.text.length : 0),
          0,
        );
        const whole = textBytes <= MAX_READ_TEXT;
        return {
          data: {
            id,
            shortId: notebook.refNamer()(id),
            title: item.title,
            kind,
            folderId: item.folderId,
            ...(item.inTrash ? { inTrash: true } : {}),
            updatedAt: iso(item.updatedAt),
            baseVersion: item.baseVersion,
            files: item.files.map((file) =>
              file.kind === 'text'
                ? {
                    path: file.path,
                    kind: 'text',
                    chars: file.text.length,
                    ...(whole ? { text: file.text } : {}),
                  }
                : { path: file.path, kind: 'attachment', attachment: file.attachment },
            ),
            ...(whole
              ? {}
              : {
                  notice: `Its text files hold ${textBytes} characters, more than one answer gives: read each with path.`,
                }),
          },
        };
      };
    case 'write':
      return (notebook, args) => {
        const id = args['id'] as string;
        const path = args['path'] as string;
        const done = notebook.writeItemFile(id, kind, path, args['text'] as string, baseOf(args));
        return { data: { id, path, [done]: true, baseVersion: notebook.itemVersion(id, kind) } };
      };
    case 'writeFiles':
      return (notebook, args) => {
        const id = args['id'] as string;
        const done = notebook.writeItemFiles(id, kind, changedFiles(args['files']), baseOf(args));
        const said = Object.fromEntries(
          Object.entries(done).filter(([, paths]) => paths.length > 0),
        );
        return { data: { id, ...said, baseVersion: notebook.itemVersion(id, kind) } };
      };
    case 'edit':
      return (notebook, args) => {
        const id = args['id'] as string;
        const path = args['path'] as string;
        const replaced = notebook.editItemFile(
          id,
          kind,
          path,
          {
            find: args['find'] as string,
            replace: args['replace'] as string,
            all: args['all'] === true,
          },
          baseOf(args),
        );
        return { data: { id, path, replaced, baseVersion: notebook.itemVersion(id, kind) } };
      };
    case 'delete':
      return (notebook, args) => {
        const id = args['id'] as string;
        const path = args['path'] as string;
        notebook.deleteItemFile(id, kind, path, baseOf(args));
        return { data: { id, deleted: path, baseVersion: notebook.itemVersion(id, kind) } };
      };
    case 'rename':
      return (notebook, args) => {
        const id = args['id'] as string;
        notebook.renameItemFile(
          id,
          kind,
          args['from'] as string,
          args['to'] as string,
          baseOf(args),
        );
        return {
          data: {
            id,
            from: args['from'],
            to: args['to'],
            baseVersion: notebook.itemVersion(id, kind),
          },
        };
      };
    case 'readData':
      return (notebook, args) => {
        const id = args['id'] as string;
        const { title, updatedAt, baseVersion, snapshot, stats } = notebook.readItemData(id, kind);
        const key = typeof args['key'] === 'string' ? args['key'] : undefined;
        const shared = args['shared'] === true;
        if (key !== undefined) {
          const bag = shared ? snapshot.shared : snapshot.kv;
          const exists = Boolean(bag && Object.prototype.hasOwnProperty.call(bag, key));
          return {
            data: {
              id,
              title,
              key,
              shared,
              exists,
              value: exists ? bag![key] : null,
              updatedAt: iso(updatedAt),
              baseVersion,
            },
          };
        }
        const collection = typeof args['collection'] === 'string' ? args['collection'] : undefined;
        if (collection !== undefined) {
          const all = snapshot.collections[collection] ?? [];
          const offset =
            typeof args['offset'] === 'number' && args['offset'] > 0
              ? Math.floor(args['offset'])
              : 0;
          const limit =
            typeof args['limit'] === 'number' && args['limit'] > 0
              ? Math.floor(args['limit'])
              : 100;
          const records = all.slice(offset, offset + limit);
          return {
            data: {
              id,
              title,
              collection,
              total: all.length,
              offset,
              records,
              updatedAt: iso(updatedAt),
              baseVersion,
            },
          };
        }
        const prefix = typeof args['prefix'] === 'string' ? args['prefix'] : undefined;
        const filterObj = (obj: Readonly<Record<string, unknown>> | undefined) =>
          prefix === undefined
            ? obj
            : Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => k.startsWith(prefix)));
        return {
          data: {
            id,
            title,
            updatedAt: iso(updatedAt),
            baseVersion,
            stats,
            kv: filterObj(snapshot.kv) ?? {},
            ...(snapshot.shared ? { shared: filterObj(snapshot.shared) } : {}),
            ...(prefix === undefined ? { collections: snapshot.collections } : {}),
          },
        };
      };
    case 'writeData':
      return (notebook, args) => {
        const id = args['id'] as string;
        const colRaw = args['collection'] as
          | {
              name?: unknown;
              add?: unknown;
              update?: unknown;
              delete?: unknown;
            }
          | undefined;
        const mutation: Parameters<typeof notebook.writeItemData>[2] = {
          ...(args['clear'] === true ? { clear: true } : {}),
          ...(args['set'] && typeof args['set'] === 'object' && !Array.isArray(args['set'])
            ? { set: args['set'] as Record<string, unknown> }
            : {}),
          ...(Array.isArray(args['delete']) ? { delete: args['delete'] as string[] } : {}),
          ...(args['sharedSet'] &&
          typeof args['sharedSet'] === 'object' &&
          !Array.isArray(args['sharedSet'])
            ? { sharedSet: args['sharedSet'] as Record<string, unknown> }
            : {}),
          ...(Array.isArray(args['sharedDelete'])
            ? { sharedDelete: args['sharedDelete'] as string[] }
            : {}),
          ...(colRaw && typeof colRaw === 'object' && typeof colRaw.name === 'string'
            ? {
                collection: {
                  name: colRaw.name,
                  ...(Array.isArray(colRaw.add)
                    ? { add: colRaw.add as Record<string, unknown>[] }
                    : {}),
                  ...(Array.isArray(colRaw.update)
                    ? {
                        update: colRaw.update as {
                          id: string;
                          patch: Record<string, unknown>;
                        }[],
                      }
                    : {}),
                  ...(Array.isArray(colRaw.delete) ? { delete: colRaw.delete as string[] } : {}),
                },
              }
            : {}),
        };
        const result = notebook.writeItemData(id, kind, mutation, baseOf(args));
        return {
          data: {
            id,
            ...(result.addedIds.length > 0 ? { addedIds: result.addedIds } : {}),
            stats: result.stats,
            baseVersion: result.baseVersion,
          },
        };
      };
    case 'preview':
      return async (notebook, args) => {
        const preview = tool.kindSpec.preview!;
        const item = notebook.readItem(args['id'] as string, kind);
        const { snapshot: pageData } = notebook.readItemData(args['id'] as string, kind);
        const files: Record<string, string> = {};
        const attachments = new Map<string, string>();
        for (const file of item.files) {
          if (file.kind === 'text') files[file.path] = file.text;
          else attachments.set(file.path, file.attachment);
        }
        const answer = await preview({
          files,
          attachment: async (path) => {
            const ref = attachments.get(path);
            return ref ? notebook.attachmentAt(ref) : null;
          },
          width: typeof args['width'] === 'number' ? args['width'] : 1280,
          height: typeof args['height'] === 'number' ? args['height'] : 800,
          waitMs: typeof args['waitMs'] === 'number' ? args['waitMs'] : 1000,
          theme: args['theme'] === 'dark' ? 'dark' : 'light',
          pageData,
        });
        if ('error' in answer) {
          return { error: `${tool.name} couldn’t run it: ${answer.error}`, result: 'failed' };
        }
        return {
          data: {
            id: item.id,
            errors: answer.errors,
            blocked: answer.blocked,
            ...(answer.png ? {} : { notice: 'It showed nothing to picture.' }),
          },
          ...(answer.png
            ? { images: [{ data: toBase64(answer.png), mimeType: 'image/png' }] }
            : {}),
        };
      };
    case 'code':
      return async (notebook, args) => {
        const code = tool.codeTool!;
        const item = notebook.readItem(args['id'] as string, kind);
        const files: Record<string, string> = {};
        const attachments: string[] = [];
        for (const file of item.files) {
          if (file.kind === 'text') files[file.path] = file.text;
          else attachments.push(file.path);
        }
        const rest = { ...args };
        delete rest['id'];
        const answer = await code.run({ files, attachments, args: rest });
        if ('error' in answer && answer.engine && !code.writes) {
          // The sandbox couldn't load here (PEN-335): a plain scan of what the files name.
          const text = `${code.name} couldn’t run here (${answer.error}), so this is a simpler scan of the files its HTML, CSS and JavaScript name:\n${referenceScanText(files, attachments)}`;
          return { data: { id: item.id, result: text, fallback: true }, text: [text] };
        }
        if ('error' in answer)
          return { error: `${code.name} stopped: ${answer.error}`, result: 'failed' };
        // A tool that writes changes only its item's files, through the same checks (PEN-296 T5).
        const changed: string[] = [];
        const removed: string[] = [];
        if (code.writes && answer.change) {
          for (const [path, text] of Object.entries(answer.change)) {
            if (text === null) {
              if (path in files || attachments.includes(path)) {
                notebook.deleteItemFile(item.id, kind, path);
                removed.push(path);
              }
            } else if (notebook.writeItemFile(item.id, kind, path, text) !== 'same') {
              changed.push(path);
            }
          }
        }
        return {
          data: {
            id: item.id,
            result: answer.text,
            ...(changed.length > 0 ? { changed } : {}),
            ...(removed.length > 0 ? { removed } : {}),
          },
          text: [answer.text],
        };
      };
  }
}
