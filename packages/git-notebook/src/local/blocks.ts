/**
 * Plugin blocks in notes, for agents (PEN-296 T5): a block is a picture linked to its source
 * file, both attachments, alone in its paragraph:
 *
 *     [![Excalidraw Diagram](attachments/<sha256>.svg)](attachments/<sha256>.excalidraw)
 *
 * An agent reads a block's source, makes a block from a source, or changes one's source. Each
 * change keeps a new source and a picture: drawn by the host when it can (`BlockRender`), else
 * the placeholder every app redraws when the note opens (`@penmoss/core/block-picture`).
 */
import { BLOCK_PLACEHOLDER_PATH, BLOCK_PLACEHOLDER_SVG } from '@penmoss/core/block-picture';
import { MAX_ATTACHMENT_BYTES, sha256Hex } from '@penmoss/core/attachments';
import { formatBytes } from '@penmoss/core/words';
import { planEdit, type EditOp } from '@penmoss/model/edit-engine';
import { versionMarkdown } from '@penmoss/model/markdown';
import type { NotebookOps } from '../ops';
import { LocalError, fail, type NoteCatalog } from './catalog';
import type { LocalAttachments } from './attachments';
import type { LocalNoteWrites } from './note-writes';

/** A block in a note: its source and picture attachments' paths, and its alt text. */
export interface NoteBlock {
  readonly source: string;
  readonly picture: string;
  readonly alt: string;
  /** Its picture is the placeholder: no app has drawn it yet. */
  readonly drawn: boolean;
}

/** A picture the host drew for a block: its bytes and type. */
export interface BlockPicture {
  readonly bytes: Uint8Array;
  readonly ext: 'svg' | 'png' | 'webp';
}

const BLOCK =
  /\[!\[((?:[^\]\\]|\\.)*)\]\(([^()\s]+)\)\]\((attachments\/[0-9a-f]{64}\.([a-z0-9]{1,10}))\)/g;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });

/** Blocks in notes, for `LocalNotebook`. */
export class LocalBlocks {
  constructor(
    private readonly notes: NoteCatalog,
    private readonly ops: NotebookOps,
    private readonly writes: LocalNoteWrites,
    private readonly files: LocalAttachments,
  ) {}

  /** Each block in a note whose source has extension `ext`, in the note's order. */
  blocksIn(id: string, ext: string): NoteBlock[] {
    const { doc } = this.notes.requireNote(id);
    return blocksOf(versionMarkdown(doc), ext);
  }

  /** A block's source text, or `block_not_found`. */
  async readBlock(
    id: string,
    ext: string,
    source: string,
  ): Promise<{ block: NoteBlock; text: string }> {
    const block = this.find(id, ext, source);
    const bytes = await this.files.attachmentAt(block.source);
    if (!bytes) {
      throw new LocalError(
        404,
        'file_not_found',
        `The block's source ${block.source} isn't here yet`,
      );
    }
    try {
      return { block, text: decoder.decode(bytes) };
    } catch {
      throw new LocalError(422, 'invalid_request', `The block's source ${block.source} isn't text`);
    }
  }

  /** Makes a block from `text` at the end of the note, or of the section under `heading`. */
  async createBlock(input: {
    readonly id: string;
    readonly ext: string;
    readonly name: string;
    readonly text: string;
    readonly picture: BlockPicture | null;
    readonly heading?: string;
  }): Promise<{ block: NoteBlock; baseVersion: number }> {
    const { doc } = this.notes.writableNote(input.id);
    const source = await this.keep(encoder.encode(input.text), input.ext);
    const picture = await this.keepPicture(input.picture);
    const alt = input.name.replace(/[[\]\\\n\r]/g, ' ').trim();
    const markdown = `[![${alt}](${picture})](${source})`;
    const op: EditOp = {
      op: 'append',
      markdown,
      ...(input.heading === undefined ? {} : { heading: input.heading }),
    };
    const dry = planEdit(doc, op, this.notes.resolver(doc));
    if (!dry.ok) return fail(dry);
    const reply = this.writes.edit(input.id, op, null);
    return {
      block: { source, picture, alt, drawn: picture !== BLOCK_PLACEHOLDER_PATH },
      baseVersion: reply.baseVersion,
    };
  }

  /** Gives a block a new source (and picture): every copy of it in the note changes. */
  async updateBlock(input: {
    readonly id: string;
    readonly ext: string;
    readonly source: string;
    readonly text: string;
    readonly picture: BlockPicture | null;
  }): Promise<{ block: NoteBlock; baseVersion: number; same: boolean }> {
    this.notes.writableNote(input.id);
    const old = this.find(input.id, input.ext, input.source);
    const source = await this.keep(encoder.encode(input.text), input.ext);
    if (source === old.source && old.drawn) {
      return {
        block: old,
        baseVersion: this.notes.remember(input.id, this.notes.requireNote(input.id).doc),
        same: true,
      };
    }
    const picture = await this.keepPicture(input.picture);
    const { doc } = this.notes.requireNote(input.id);
    const constructs = [...versionMarkdown(doc).matchAll(BLOCK)]
      .filter((match) => match[3] === old.source)
      .map((match) => match[0]);
    const find = constructs[0]!;
    const op: EditOp = {
      op: 'replace',
      find,
      replace: `[![${old.alt}](${picture})](${source})`,
      all: true,
      scope: 'markdown',
    };
    const reply = this.writes.edit(input.id, op, null);
    return {
      block: { source, picture, alt: old.alt, drawn: picture !== BLOCK_PLACEHOLDER_PATH },
      baseVersion: reply.baseVersion,
      same: false,
    };
  }

  private find(id: string, ext: string, source: string): NoteBlock {
    const wanted = source.replace(/^\.?\/?/, '');
    const found = this.blocksIn(id, ext).find((block) => block.source === wanted);
    if (!found) {
      throw new LocalError(
        404,
        'block_not_found',
        `The note has no such block (${source}); its blocks' sources come from read_note or the block tools' list`,
      );
    }
    return found;
  }

  /** Keeps `bytes` as an attachment for the next sync: its path. */
  private async keep(bytes: Uint8Array, ext: string): Promise<string> {
    if (bytes.length === 0) throw new LocalError(400, 'invalid_request', 'The source is empty');
    if (bytes.length > MAX_ATTACHMENT_BYTES) {
      throw new LocalError(
        413,
        'file_too_large',
        `The source is ${formatBytes(bytes.length)}; a git notebook keeps files of at most ${formatBytes(MAX_ATTACHMENT_BYTES)}`,
      );
    }
    const sha256 = await sha256Hex(bytes as Uint8Array<ArrayBuffer>);
    await this.notes.op(() => this.ops.keepAttachment(bytes, ext));
    return `attachments/${sha256}.${ext}`;
  }

  private keepPicture(picture: BlockPicture | null): Promise<string> {
    return picture
      ? this.keep(picture.bytes, picture.ext)
      : this.keep(encoder.encode(BLOCK_PLACEHOLDER_SVG), 'svg');
  }
}

/** The blocks in a note's markdown whose source has extension `ext`. */
function blocksOf(markdown: string, ext: string): NoteBlock[] {
  const seen = new Set<string>();
  const out: NoteBlock[] = [];
  for (const match of markdown.matchAll(BLOCK)) {
    if (match[4] !== ext || seen.has(match[3]!)) continue;
    seen.add(match[3]!);
    out.push({
      alt: match[1]!.replace(/\\(.)/g, '$1'),
      picture: match[2]!,
      source: match[3]!,
      drawn: !match[2]!.endsWith(BLOCK_PLACEHOLDER_PATH),
    });
  }
  return out;
}
