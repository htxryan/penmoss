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

/** Attachments, for `LocalNotebook`. */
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
    await this.notes.op(() => this.ops.keepAttachment(bytes, ext));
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
}
