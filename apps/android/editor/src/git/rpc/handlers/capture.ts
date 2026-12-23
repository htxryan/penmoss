/**
 * Capture, web clip, sample notes, daily note, and attachment RPC handlers (8 ops)
 * for Android's engine page (PEN-413).
 */
import { parseMarkdown } from '@penmoss/core';
import { ulid } from '@penmoss/core/ids';
import { isTimeZone, todayIn } from '@penmoss/core/periodic';
import { LocalError } from '@penmoss/git-notebook/local';
import { appendCapture, captureTime, splitCapture } from '@penmoss/model/capture';
import { isoWithOffset } from '@penmoss/model/note';
import { setProperty } from '@penmoss/model/properties';
import { SAMPLE_DRAWING_SCENE, SAMPLE_DRAWING_SVG, sampleNotes } from '@penmoss/model/sample-notes';
import { inboxFolder, readWorkspace, registerNote } from '@penmoss/model/workspace';
import {
  done,
  refusal,
  textOf,
  type Body,
  type NotebookAnswer,
  type OpHandler,
  type RpcContext,
} from '../context';

export type CaptureOp =
  | 'capture'
  | 'clipRead'
  | 'clipCompose'
  | 'sampleNotes'
  | 'dailyNote'
  | 'putAttachment'
  | 'attachmentSize'
  | 'attachment';

const MAX_CAPTURES = 2_000;
const CAPTURE_ID = /^[A-Za-z0-9_-]{1,80}$/;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SHA256 = /^[0-9a-f]{64}$/;
const CLIP_TITLE_MAX = 300;

/** A capture's Inbox note id: the capture's own when it is a ULID, else one made from its SHA-256. */
export async function captureNoteId(captureId: string): Promise<string> {
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(captureId)) return captureId;
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`penmoss-capture:${captureId}`)),
  );
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of digest) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 26) {
      out += CROCKFORD[(value >> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length === 26) break;
  }
  return CROCKFORD[CROCKFORD.indexOf(out[0]!) & 7] + out.slice(1);
}

function clipOf(value: unknown): { readonly title: string; readonly source: string } | null {
  if (!value || typeof value !== 'object') return null;
  const clip = value as Body;
  const title = textOf(clip['title']).trim().slice(0, CLIP_TITLE_MAX);
  const source = textOf(clip['source']);
  if (!title || !/^https?:\/\//i.test(source)) {
    throw new LocalError(400, 'invalid_request', 'A clip needs a title and a web address');
  }
  return { title, source };
}

async function clipRead(args: Body, bytes: Uint8Array | null) {
  const [{ decodePage }, { readPage }] = await Promise.all([
    import('@penmoss/core/clip'),
    import('@penmoss/editor/clip'),
  ]);
  const url = textOf(args['url']);
  if (!bytes || !/^https?:\/\//i.test(url)) {
    throw new LocalError(400, 'invalid_request', 'A page needs its bytes and address');
  }
  const contentType = typeof args['contentType'] === 'string' ? args['contentType'] : null;
  return { page: readPage(decodePage(bytes, contentType), url, new DOMParser()) };
}

async function clipCompose(args: Body) {
  const [{ composeClip }, core] = await Promise.all([
    import('@penmoss/editor/clip'),
    import('@penmoss/core'),
  ]);
  const url = textOf(args['url']);
  const stored = new Map<string, string>();
  const pictures = args['stored'];
  if (pictures && typeof pictures === 'object') {
    for (const [address, path] of Object.entries(pictures as Body)) {
      if (typeof path === 'string' && path.startsWith('attachments/')) stored.set(address, path);
    }
  }
  const shot = args['screenshot'] as Body | null | undefined;
  const screenshot =
    shot && typeof shot['path'] === 'string' && shot['path'].startsWith('attachments/')
      ? { path: shot['path'], cut: shot['cut'] === true }
      : null;
  const read = args['page'] as import('@penmoss/editor/clip').ReadPage | null | undefined;
  return composeClip(
    {
      url,
      finalUrl: textOf(args['finalUrl']) || url,
      text: textOf(args['text']),
      read: read && typeof read === 'object' ? read : null,
      stored,
      screenshot,
    },
    new DOMParser(),
    core,
  );
}

export function createCaptureHandlers(ctx: RpcContext): Record<CaptureOp, OpHandler> {
  const handleAttachment = async (
    op: 'putAttachment' | 'attachmentSize' | 'attachment',
    args: Body,
    bytes: Uint8Array | null,
  ): Promise<NotebookAnswer> => {
    const sha256 = textOf(args['sha256']);
    if (!SHA256.test(sha256)) return refusal('invalid_request', 'Not an attachment');
    if (op === 'putAttachment') {
      const ext = (typeof args['ext'] === 'string' ? args['ext'] : 'bin').toLowerCase();
      if (!/^[a-z0-9]{1,10}$/.test(ext)) {
        return refusal('invalid_request', 'Not a file extension');
      }
      const kept = await ctx.write(() =>
        ctx.notebook.keepAttachment(
          sha256,
          bytes ?? new Uint8Array(),
          ext,
          textOf(args['note']) || undefined,
        ),
      );
      return done(kept);
    }
    const file = await ctx.notebook.attachmentBySha(sha256);
    if (op === 'attachmentSize') return done({ size: file ? file.byteLength : null });
    return file
      ? { ok: true, value: null, bytes: file }
      : refusal('not_found', 'No such attachment');
  };

  return {
    capture: async (args) => {
      const id = textOf(args['id']);
      const text = textOf(args['text']);
      if (!CAPTURE_ID.test(id))
        throw new LocalError(400, 'invalid_request', 'A capture needs an id');
      if (!text.trim()) throw new LocalError(400, 'invalid_request', 'Nothing to capture');
      const clip = clipOf(args['clip']);
      const destination = clip || args['destination'] === 'inbox' ? 'inbox' : 'daily';
      const state = ctx.getState();
      const known = state.captures[id];
      if (known) return done({ id, noteId: known.noteId, destination, changed: false });
      const at = Number.isFinite(Number(args['capturedAt']))
        ? Number(args['capturedAt'])
        : ctx.hooks.now();
      const zone =
        typeof args['timeZone'] === 'string' && isTimeZone(args['timeZone'])
          ? args['timeZone']
          : ctx.ops.timeZone();
      const targetId = await captureNoteId(id);
      const noteId = await ctx.write(() => {
        if (destination === 'daily') {
          const day = ctx.ops.daily({
            kind: 'daily',
            date: todayIn(zone, new Date(at)).toString(),
            create: true,
          });
          appendCapture(ctx.ops.note(day.id)!, text, captureTime(new Date(at), zone));
          return day.id;
        }
        const { title, body: markdown } = clip
          ? { title: clip.title, body: text }
          : splitCapture(text);
        const inbox = inboxFolder(ctx.workspace, ctx.ops.salt);
        const made = ctx.ops.createNote({
          id: targetId,
          title,
          folderId: inbox,
          body: parseMarkdown(markdown).doc,
        });
        if (clip) setProperty(ctx.ops.note(made)!, 'source', clip.source);
        return made;
      });
      const latest = ctx.getState();
      const captures = Object.entries({ ...latest.captures, [id]: { noteId, at } })
        .sort((a, b) => a[1].at - b[1].at)
        .slice(-MAX_CAPTURES);
      await ctx.saveState({ ...latest, captures: Object.fromEntries(captures) });
      return done({ id, noteId, destination, changed: true });
    },

    clipRead: async (args, bytes) => done(await clipRead(args, bytes)),
    clipCompose: async (args) => done(await clipCompose(args)),

    sampleNotes: async () =>
      done(
        await ctx.engine.exclusive(async () => {
          if (readWorkspace(ctx.workspace).notes.length > 0) return { id: null };
          const encoder = new TextEncoder();
          const scene = await ctx.ops.keepAttachment(
            encoder.encode(SAMPLE_DRAWING_SCENE),
            'excalidraw',
          );
          const svg = await ctx.ops.keepAttachment(encoder.encode(SAMPLE_DRAWING_SVG), 'svg');
          const at = ctx.hooks.now();
          const notes = sampleNotes(
            { parseMarkdown },
            {
              platform: 'android',
              created: isoWithOffset(new Date(at)),
              at,
              ids: { guide: ulid(at), garden: ulid(at), thread: ulid(at), comment: ulid(at) },
              drawing: { svg: svg.path, scene: scene.path },
            },
          );
          for (const note of notes) {
            ctx.engine.replica.adopt(note.id, note.update);
            registerNote(ctx.workspace, { id: note.id, folderId: null });
          }
          await ctx.hooks.changed();
          return { id: notes[0]!.id };
        }),
      ),

    dailyNote: async (args) => {
      const reply = await ctx.write(() =>
        ctx.notebook.daily({
          period: args['period'] === 'weekly' ? 'weekly' : 'daily',
          ...(typeof args['date'] === 'string' ? { date: args['date'] } : {}),
        }),
      );
      return done({ id: reply.id, created: reply.created });
    },

    putAttachment: (args, bytes) => handleAttachment('putAttachment', args, bytes),
    attachmentSize: (args, bytes) => handleAttachment('attachmentSize', args, bytes),
    attachment: (args, bytes) => handleAttachment('attachment', args, bytes),
  };
}
