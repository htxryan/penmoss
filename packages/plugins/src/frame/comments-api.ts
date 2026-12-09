/**
 * Comments for a plug-in's frames (PEN-296 T3), with the comments permission: the item's threads
 * (`comments.list`, and a `comments` event when they change), and the app's Comments tab opened
 * to write one (`comments.compose`) or to show one (`comments.reveal`). The frame never writes a
 * comment itself: a person does, in the app's own panel.
 */
import { readThreads, type ThreadData } from '@penmoss/model/comments';
import { FrameError, type Handler, type StartedFrame } from '@penmoss/plugin-runner/host';
import type * as Y from '@y/y';

/** A thread as a frame sees it: who wrote what, never the anchors' internals. */
function shown(thread: ThreadData) {
  return {
    id: thread.id,
    status: thread.status,
    quote: thread.quote,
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
  /** Opens the app's Comments to write a thread on the item; false where it can't. */
  readonly compose: () => boolean;
  /** Opens the app's Comments at a thread; false where it can't. */
  readonly reveal: (thread: string) => boolean;
}): {
  readonly handlers: Record<string, Handler>;
  readonly started: (frame: StartedFrame) => void;
  readonly dispose: () => void;
} {
  const { doc, allowed } = options;
  const check = () => {
    if (!allowed) throw new FrameError('not_allowed', 'It needs Read and Add Comments.');
  };
  const frames = new Set<StartedFrame>();
  const list = () => readThreads(doc).map(shown);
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
    'comments.compose': () => {
      check();
      if (!options.compose()) throw new FrameError('failed', 'Comments can’t open here.');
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
    dispose: () => {
      doc.off('update', onUpdate);
      frames.clear();
    },
  };
}
