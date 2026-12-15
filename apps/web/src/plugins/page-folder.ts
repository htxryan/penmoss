/**
 * A page's folder on this Mac (PEN-334): Open In… writes the page's files into a folder of its
 * own (`apps/desktop/src/page-folders.ts`) and keeps the two in step while this window is open.
 * The page's Yjs stays the truth: each change of its files is written to the folder, and a file
 * saved in the folder (VS Code, TextEdit, Claude Code in a terminal) is written into the page, as
 * text when it reads as UTF-8 and as an attachment otherwise.
 */
import {
  deleteItemFile,
  readItemFiles,
  readItemText,
  writeItemAttachment,
  writeItemText,
  type ItemFile,
} from '@penmoss/model/item';
import {
  clearPageData,
  importPageDataJson,
  PAGE_DATA_FILE,
  serializePageData,
} from '@penmoss/model/page-data';
import type * as Y from '@y/y';
import { desktop, type PageFolderChange } from '../desktop/bridge';
import type { GitSource } from '../sources/git-source';

/** The origin of a write that came from the folder, so it isn't written back to it. */
const FROM_FOLDER = { pageFolder: true };

/** The page's changes are written to its folder this long after they stop. */
const WRITE_MS = 200;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

interface Held {
  readonly path: Promise<string | null>;
  readonly close: () => void;
}

const held = new Map<string, Held>();

const stampOf = (file: ItemFile) =>
  file.kind === 'text' ? `t:${file.text}` : `a:${file.attachment}`;

/** The page's files plus its projected `penmoss-data.json` when CRDT data exists. */
function folderViewFiles(doc: Y.Doc): ItemFile[] {
  const serializedData = serializePageData(doc);
  const files = readItemFiles(doc).filter(
    (file) => !(serializedData !== null && file.path === PAGE_DATA_FILE),
  );
  if (serializedData !== null) {
    files.push({ path: PAGE_DATA_FILE, kind: 'text', text: serializedData });
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
  return files;
}

/** The page's files as they go to the folder: text as UTF-8, attachments as their bytes. */
async function filesOut(
  source: GitSource,
  files: readonly ItemFile[],
): Promise<PageFolderChange[]> {
  const out: PageFolderChange[] = [];
  for (const file of files) {
    if (file.kind === 'text') {
      out.push([file.path, encoder.encode(file.text)]);
      continue;
    }
    const bytes = await source.notes.attachments.bytes(file.attachment).catch(() => null);
    if (bytes) out.push([file.path, new Uint8Array(bytes)]);
  }
  return out;
}

/** A file from the folder as the page holds it: text when it is UTF-8 with no NUL. */
function asText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/** The page's entry: page.json's `entry`, else index.html. */
export function pageEntry(doc: Y.Doc): string {
  try {
    const entry = (JSON.parse(readItemText(doc, 'page.json') ?? '{}') as { entry?: unknown }).entry;
    return typeof entry === 'string' && entry ? entry : 'index.html';
  } catch {
    return 'index.html';
  }
}

/**
 * Opens the page's folder, kept in step until the window closes; answers its path (null where
 * there is no Mac, or the folder couldn't be made). Opening it again writes it afresh.
 */
export function openPageFolder(
  source: GitSource,
  id: string,
  title: string,
): Promise<string | null> {
  const host = desktop()?.pageFolder;
  if (!host) return Promise.resolve(null);
  const key = `${source.id}/${id}`;
  held.get(key)?.close();
  const note = source.notes.openNote(id);
  let stamps = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let offDoc: (() => void) | null = null;
  let offFolder: (() => void) | null = null;
  let offStored: (() => void) | null = null;
  const close = () => {
    if (timer) clearTimeout(timer);
    offDoc?.();
    offFolder?.();
    offStored?.();
    note.close();
    held.delete(key);
    void host.close(key);
  };
  const path = (async () => {
    await note.ready;
    const doc = note.replica.doc;
    const files = folderViewFiles(doc);
    stamps = new Map(files.map((file) => [file.path, stampOf(file)]));
    const opened = await host.open(key, title, await filesOut(source, files));
    if (!opened) {
      close();
      return null;
    }
    // Files saved in the folder: the page takes them.
    const take = async (changes: readonly PageFolderChange[]) => {
      for (const [at, bytes] of changes) {
        if (bytes === null) {
          if (at === PAGE_DATA_FILE) clearPageData(doc, FROM_FOLDER);
          else deleteItemFile(doc, at, FROM_FOLDER);
          stamps.delete(at);
          continue;
        }
        const text = asText(bytes);
        try {
          if (text !== null) {
            if (at === PAGE_DATA_FILE) {
              if (serializePageData(doc) !== text && importPageDataJson(doc, text, FROM_FOLDER)) {
                const canonical = serializePageData(doc);
                if (canonical !== null) stamps.set(at, `t:${canonical}`);
              }
            } else {
              if (readItemText(doc, at) !== text) writeItemText(doc, at, text, FROM_FOLDER);
              stamps.set(at, `t:${text}`);
            }
          } else {
            const ext = /\.([a-z0-9]{1,10})$/i.exec(at)?.[1]?.toLowerCase() ?? 'bin';
            const ref = (
              await source.notes.attachments.addFile(new Uint8Array(bytes), `file.${ext}`)
            ).path;
            writeItemAttachment(doc, at, ref, FROM_FOLDER);
            stamps.set(at, `a:${ref}`);
          }
        } catch {
          // Too big for a page, or not a path it may hold: the folder keeps it alone.
        }
      }
    };
    /**
     * Each open copy of a note in a window keeps its own document, in step through the store: the
     * page on screen takes the folder's files once this copy has stored them.
     */
    const relay = async () => {
      await note.saveNow();
      await source.notes.pullStored([id]);
    };
    // What was saved there while Penmoss was closed.
    await take(opened.changes);
    if (opened.changes.length > 0) await relay();
    // The page changed here, by an agent or on another device: the folder follows.
    const push = async () => {
      timer = null;
      const now = folderViewFiles(doc);
      const changed = now.filter((file) => stamps.get(file.path) !== stampOf(file));
      const gone = [...stamps.keys()].filter((at) => !now.some((file) => file.path === at));
      stamps = new Map(now.map((file) => [file.path, stampOf(file)]));
      if (changed.length === 0 && gone.length === 0) return;
      await host.write(key, [
        ...(await filesOut(source, changed)),
        ...gone.map((at): PageFolderChange => [at, null]),
      ]);
    };
    const onUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === FROM_FOLDER) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void push(), WRITE_MS);
    };
    doc.on('update', onUpdate);
    offDoc = () => doc.off('update', onUpdate);
    offFolder = host.onChanged((event) => {
      if (event.key !== key) return;
      void take(event.changes).then(relay);
    });
    // The page changed in another copy here (its frame, the editor of its comments): this one
    // reads what that one stored, and the folder follows.
    offStored = source.notes.onStored((ids) => {
      if (ids.includes(id)) void note.keeper.pullStored().catch(() => false);
    });
    return opened.path;
  })();
  held.set(key, { path, close });
  return path;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const each of [...held.values()]) each.close();
  });
}
