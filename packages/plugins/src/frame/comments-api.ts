/**
 * Comments for a plug-in's frames (PEN-296 T3), with the comments permission: the item's threads
 * (`comments.list`, and a `comments` event when they change), and the app's Comments tab opened
 * to write one (`comments.compose`) or to show one (`comments.reveal`). The frame never writes a
 * comment itself: a person does, in the app's own panel.
 */
import {
  itemAnchor,
  itemPlaceLabel,
  orderThreads,
  readThreads,
  wholeLines,
  type ItemDraft,
  type ItemPlace,
  type PlacedThread,
} from '@penmoss/model/comments';
import { readItemText } from '@penmoss/model/item';
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import type * as Y from '@y/y';

export type { ItemDraft };

/** Where a thread is, as a frame sees it: the file, its lines now, the element (PEN-297 T8). */
function placeOf(placed: PlacedThread) {
  const { thread, item } = placed;
  if (!thread.place || !item) return null;
  return {
    file: thread.place.file,
    label: itemPlaceLabel(thread.place, item),
    lines: item.lost ? null : { from: item.fromLine, to: item.toLine },
    ...(thread.place.element ? { element: { ...thread.place.element } } : {}),
  };
}

/** A thread as a frame sees it: who wrote what, never the anchors' internals. */
function shown(placed: PlacedThread) {
  const { thread } = placed;
  return {
    id: thread.id,
    status: thread.status,
    quote: thread.quote,
    place: placeOf(placed),
    created: thread.created,
    author: thread.author.label,
    comments: thread.comments.map((comment) => ({
      id: comment.id,
      author: comment.author.label,
      body: comment.body,
      at: comment.at,
    })),
  };
}

export function commentsApi(options: {
  readonly doc: Y.Doc;
  readonly allowed: boolean;
  /**
   * Opens the app's Comments to write a thread on the item, or on lines or an element of it
   * (`draft`, PEN-297 T8); false where it can't.
   */
  readonly compose: (draft?: ItemDraft) => boolean;
  /** Opens the app's Comments at a thread; false where it can't. */
  readonly reveal: (thread: string) => boolean;
}): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  /** Tells the frames a thread was picked in the app's panel, with where it is now. */
  readonly show: (thread: string) => void;
  readonly dispose: () => void;
} {
  const { doc, allowed } = options;
  const check = () => {
    if (!allowed) throw new FrameError('not_allowed', 'It needs Read and Add Comments.');
  };
  const frames = new Set<StartedFrame>();
  const list = () => orderThreads(doc, readThreads(doc)).map(shown);
  let last = allowed ? JSON.stringify(list()) : '';
  const onUpdate = () => {
    if (!allowed || frames.size === 0) return;
    const now = JSON.stringify(list());
    if (now === last) return;
    last = now;
    const threads = JSON.parse(now) as unknown;
    for (const frame of frames) frame.emit('comments', threads);
  };
  doc.on('update', onUpdate);
  const handlers: Record<string, Handler> = {
    'comments.list': () => {
      check();
      return list();
    },
    'comments.compose': (params) => {
      check();
      const draft = params == null ? undefined : draftOf(doc, params);
      if (!options.compose(draft)) throw new FrameError('failed', 'Comments can’t open here.');
      return null;
    },
    'comments.reveal': (params) => {
      check();
      const thread = (params as { thread?: unknown } | null)?.thread;
      if (typeof thread !== 'string' || !readThreads(doc).some((each) => each.id === thread)) {
        throw new FrameError('not_found', 'No such thread on this item');
      }
      if (!options.reveal(thread)) throw new FrameError('failed', 'Comments can’t open here.');
      return null;
    },
  };
  return {
    handlers,
    started: (frame) => frames.add(frame),
    show: (id) => {
      if (!allowed) return;
      const thread = list().find((each) => each.id === id);
      if (!thread) return;
      for (const frame of frames) frame.emit('comments.show', { thread: id, place: thread.place });
    },
    dispose: () => {
      doc.off('update', onUpdate);
      frames.clear();
    },
  };
}

/**
 * A draft on lines (`{ file, from, to }`, offsets in the file's text, widened to whole lines) or
 * on an element (`{ file, element: { selector, text, tag } }`, found in the file's source by its
 * opening tag when it is there once).
 */
function draftOf(doc: Y.Doc, params: unknown): ItemDraft {
  const p = (params ?? {}) as { file?: unknown; from?: unknown; to?: unknown; element?: unknown };
  if (typeof p.file !== 'string') throw new FrameError('bad_request', 'file must be a file’s path');
  const file = p.file;
  const text = readItemText(doc, file);
  if (text === null) throw new FrameError('not_found', `There is no text file “${file}”.`);
  if (p.element !== undefined) {
    const { selector, text: words, tag } = (p.element ?? {}) as Record<string, unknown>;
    if (typeof selector !== 'string' || typeof words !== 'string' || typeof tag !== 'string') {
      throw new FrameError('bad_request', 'element needs its selector, text and tag');
    }
    const place: ItemPlace = {
      file,
      element: { selector: selector.slice(0, 500), text: words.slice(0, 200) },
    };
    const at = tag ? text.indexOf(tag) : -1;
    const once = at >= 0 && text.indexOf(tag, at + 1) < 0;
    return {
      place,
      anchor: once ? itemAnchor(doc, file, at, at + tag.length) : null,
      quote: once ? tag : '',
      label: itemPlaceLabel(place, null),
    };
  }
  if (typeof p.from !== 'number' || typeof p.to !== 'number') {
    throw new FrameError('bad_request', 'from and to must be offsets in the file');
  }
  const lines = wholeLines(
    text,
    Math.max(0, p.from),
    Math.min(text.length, Math.max(p.from, p.to)),
  );
  const anchor = itemAnchor(doc, file, lines.from, lines.to);
  if (!anchor) throw new FrameError('bad_request', 'Those lines are empty.');
  const place: ItemPlace = { file };
  const fromLine = text.slice(0, lines.from).split('\n').length;
  const toLine = fromLine + text.slice(lines.from, lines.to).split('\n').length - 1;
  return {
    place,
    anchor,
    quote: text.slice(lines.from, lines.to),
    label: itemPlaceLabel(place, {
      lost: false,
      file,
      from: lines.from,
      to: lines.to,
      fromLine,
      toLine,
      refound: false,
    }),
  };
}
