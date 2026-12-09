/** What a plug-in kind's tools do (PEN-296 T5): an item's files, read and changed. */
import { LocalError } from '../notebook';
import type { KindTool } from '../tools/kinds';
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
          return { data: { id, path, text: notebook.readItemFile(id, kind, path) } };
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
        const done = notebook.writeItemFile(id, kind, path, args['text'] as string);
        return { data: { id, path, [done]: true } };
      };
    case 'edit':
      return (notebook, args) => {
        const id = args['id'] as string;
        const path = args['path'] as string;
        const replaced = notebook.editItemFile(id, kind, path, {
          find: args['find'] as string,
          replace: args['replace'] as string,
          all: args['all'] === true,
        });
        return { data: { id, path, replaced } };
      };
    case 'delete':
      return (notebook, args) => {
        const id = args['id'] as string;
        const path = args['path'] as string;
        notebook.deleteItemFile(id, kind, path);
        return { data: { id, deleted: path } };
      };
    case 'rename':
      return (notebook, args) => {
        const id = args['id'] as string;
        notebook.renameItemFile(id, kind, args['from'] as string, args['to'] as string);
        return { data: { id, from: args['from'], to: args['to'] } };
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
