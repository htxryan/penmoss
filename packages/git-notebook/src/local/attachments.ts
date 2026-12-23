/**
 * A git notebook's attachments (T42, A828): kept for the next sync, and read from this device or
 * from the branch (T19 of PEN-219).
 */
import {
  attachmentPath,
  filePath,
  isImageType,
  MAX_ATTACHMENT_BYTES,
  parseAttachmentPath,
  sha256Hex,
  sniffFileType,
} from '@penmoss/core/attachments';
import { fromBase64 } from '@penmoss/core/base64';
import { formatBytes } from '@penmoss/core/words';
import { planEdit, type EditOp } from '@penmoss/model/edit-engine';
import { versionMarkdown } from '@penmoss/model/markdown';
import type { NotebookOps } from '../ops';
import { LocalError, fail, type NoteCatalog } from './catalog';
import type { LocalNoteWrites } from './note-writes';
import { bestEffort } from '@penmoss/core/best-effort';

/** The extensions tried in this device's store, which cannot be listed; the branch's can. */
const ATTACHMENT_EXTS = [
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'pdf',
  'bin',
  'heic',
  'avif',
  'excalidraw',
  'docx',
  'xlsx',
  'pptx',
  'csv',
  'txt',
  'zip',
  'mp3',
  'm4a',
  'wav',
  'mp4',
  'mov',
] as const;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const EXT_RE = /^[a-z0-9]{1,10}$/;

export class LocalAttachments {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
    private readonly writes: LocalNoteWrites,
  ) {}

  /**
   * An attachment's bytes by its path (`attachments/<sha256>.<ext>`): kept on this device, else
   * read from the branch's head (another writer's), as a note shows it. Null when neither has it.
   */
  async attachmentAt(path: string): Promise<Uint8Array | null> {
    const name = path.startsWith('attachments/') ? path.slice('attachments/'.length) : path;
    if (!/^[0-9a-f]{64}\.[a-z0-9]{1,10}$/.test(name)) return null;
    const engine = this.ops.engine;
    const local = await engine.storage.readAttachment(name).catch(() => null);
    if (local) return local;
    const head = engine.replica.state.lastHead;
    if (!head) return null;
    const file = `${engine.transport.root}attachments/${name}`;
    try {
      return (await engine.transport.read(head, [file])).get(file) ?? null;
    } catch {
      return null;
    }
  }

  /** `POST /api/notes/:id/attachments` (T42): stored for the next sync, which commits it (A828). */
  async attach(input: {
    readonly id: string;
    readonly name: string;
    readonly data: string;
    readonly alt?: string;
    readonly heading?: string;
  }) {
    const { doc } = this.notes.writableNote(input.id);
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = fromBase64(input.data);
    } catch {
      throw new LocalError(400, 'invalid_request', 'data must be the file in base64');
    }
    if (bytes.length === 0) throw new LocalError(400, 'invalid_request', 'The file is empty');
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
      throw new LocalError(
        413,
        'file_too_large',
        `The file is ${formatBytes(bytes.length)}; a git notebook keeps files of at most ${formatBytes(MAX_ATTACHMENT_BYTES)}`,
      );
    }
    const contentType = sniffFileType(bytes.subarray(0, 64));
    const sha256 = await sha256Hex(bytes);
    const path = isImageType(contentType)
      ? attachmentPath(sha256, contentType)
      : filePath(sha256, contentType, input.name);
    const label = (input.alt ?? input.name).replace(/[[\]\n\r]/g, ' ').trim();
    const markdown = isImageType(contentType)
      ? `![${label}](${path})`
      : `[${label || path}](${path})`;
    const file = { id: input.id, sha256, path, contentType, bytes: bytes.length, markdown };
    if (versionMarkdown(doc).includes(`(${path})`)) {
      // Linked already, but its file may never have arrived: kept, and sent if the branch lacks it.
      await this.ops.keepAttachment(bytes, path.slice(path.lastIndexOf('.') + 1));
      this.ops.engine.replica.markDirty(input.id);
      return { ...file, added: false, baseVersion: this.notes.remember(input.id, doc) };
    }
    const op: EditOp = {
      op: 'append',
      markdown,
      ...(input.heading === undefined ? {} : { heading: input.heading }),
    };
    // The heading must be there before the file is kept.
    const dry = planEdit(doc, op, this.notes.resolver(doc));
    if (!dry.ok) return fail(dry);
    const ext = path.slice(path.lastIndexOf('.') + 1);
    await this.ops.keepAttachment(bytes, ext);
    const reply = this.writes.edit(input.id, op, null);
    return { ...file, added: true, baseVersion: reply.baseVersion };
  }

  /**
   * A file a note links to (PEN-280), by the path its markdown gives (`attachments/<hash>.<ext>`,
   * any `../` before it): its bytes and type. Only the note's own files: `not_in_note` for another,
   * `attachment_missing` when no copy here or on the branch has it yet.
   */
  async readAttachment(id: string, path: string) {
    const { doc } = this.notes.requireNote(id);
    const parsed = parseAttachmentPath(path.trim().replace(/[?#].*$/, ''));
    if (!parsed) {
      throw new LocalError(
        400,
        'invalid_request',
        'path must be a file the note links to: attachments/<hash>.<ext>, as read_note shows it',
      );
    }
    const canonical = `attachments/${parsed.sha256}.${parsed.ext}`;
    if (!versionMarkdown(doc).includes(canonical)) {
      throw new LocalError(404, 'not_in_note', 'The note does not link to that file');
    }
    const bytes = await this.attachmentAt(canonical);
    if (!bytes) {
      throw new LocalError(
        404,
        'attachment_missing',
        'That file is not in this copy of the notebook yet',
      );
    }
    return { path: canonical, contentType: sniffFileType(bytes.subarray(0, 64)), bytes };
  }

  /**
   * Stores attachment bytes verified against their expected SHA-256 hash (A828). `noteId`: the note
   * that shows it, which may have synced already, so the next sync looks at it again.
   */
  async keepAttachment(
    sha256: string,
    bytes: Uint8Array,
    ext: string,
    noteId?: string,
  ): Promise<{ sha256: string; path: string }> {
    if (!SHA256_HEX.test(sha256)) {
      throw new LocalError(400, 'invalid_request', 'Not an attachment');
    }
    const cleanExt = ext.toLowerCase();
    if (!EXT_RE.test(cleanExt)) {
      throw new LocalError(400, 'invalid_request', 'Not a file extension');
    }
    const kept = await this.ops.keepAttachment(bytes, cleanExt);
    if (kept.sha256 !== sha256) {
      throw new LocalError(400, 'hash_mismatch', 'The file does not have that SHA-256');
    }
    if (noteId) this.ops.engine.replica.markDirty(noteId);
    return { sha256, path: kept.path };
  }

  /**
   * Finds an attachment by SHA-256 in the local store, else at the branch's head, caching
   * verified bytes back into the local store so they survive offline and clone resets (A1625).
   */
  async attachmentBySha(sha256: string): Promise<Uint8Array | null> {
    if (!SHA256_HEX.test(sha256)) {
      throw new LocalError(400, 'invalid_request', 'Not an attachment');
    }
    const engine = this.ops.engine;
    const storage = engine.storage;
    for (const ext of ATTACHMENT_EXTS) {
      const local = await storage.readAttachment(`${sha256}.${ext}`);
      if (local) return local;
    }
    const lastHead = engine.replica.state.lastHead;
    if (!lastHead) return null;
    const root = engine.transport.root;
    const folder = `${root}attachments/`;
    let files: ReadonlyMap<string, string>;
    try {
      files = await engine.transport.list(lastHead);
    } catch {
      return null;
    }
    for (const path of files.keys()) {
      const name = path.slice(folder.length);
      if (!path.startsWith(folder) || !name.startsWith(`${sha256}.`)) continue;
      const bytes = (await engine.transport.read(lastHead, [path])).get(path) ?? null;
      if (bytes && (await sha256Hex(bytes as Uint8Array<ArrayBuffer>)) === sha256) {
        await bestEffort(storage.writeAttachment(name, bytes));
      }
      return bytes;
    }
    return null;
  }
}
