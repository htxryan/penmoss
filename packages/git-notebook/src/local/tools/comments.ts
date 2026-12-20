/**
 * Comment thread MCP tool specs (T48, A775; T60, A1064): list, read, start, reply to and resolve
 * threads over the clone's own notes and as its writer.
 */
import {
  STATUS_FILTERS,
  type StatusFilter,
  type ThreadView,
} from '@penmoss/model/comment-delivery';
import type { LocalToolOutcome } from '../outcome';
import type { Schema } from './schema';
import {
  READ,
  WRITE,
  answerData,
  answerList,
  iso,
  named,
  object,
  stamp,
  withPull,
  withSkipped,
  type Args,
  type ToolSpec,
} from './shared';

const THREAD_NOTE: Schema = {
  type: 'string',
  maxLength: 80,
  description:
    'The note id (26 characters) or its short id (e.g. K7QD-9HTF2CXA), from search_notes, list_recent or list_folder.',
};
const THREAD: Schema = {
  type: 'string',
  maxLength: 40,
  description: 'The thread id, from list_comment_threads or a channel message (thread_id).',
};
const COMMENT_BODY: Schema = {
  type: 'string',
  maxLength: 20_000,
  description: 'The comment, in markdown.',
};
const THREAD_STATUS: Schema = {
  type: 'string',
  enum: STATUS_FILTERS,
  description: 'open (default), resolved, or all. Resolved threads are kept for good.',
};

/** The comment tools' names, in list order. */
export const COMMENT_TOOL_NAMES = [
  'list_comment_threads',
  'read_comment_thread',
  'create_comment_thread',
  'reply_to_comment_thread',
  'resolve_comment_thread',
] as const;

const READ_HINT = 'Read one with read_comment_thread (id: the noteId, threadId).';

function agentPlace(thread: ThreadView, full: boolean): Record<string, unknown> {
  const { place, context } = thread;
  if (place.found === 'note') return {};
  // On a plugin item's file (PEN-297 T8): the file, its lines now, its element.
  if (thread.item) {
    return {
      on: {
        file: thread.item.file,
        where: thread.item.label,
        ...(thread.item.lines ? { lines: thread.item.lines } : { linesDeleted: true }),
        ...(thread.item.element ? { element: thread.item.element } : {}),
        ...(thread.item.lines && thread.kind === 'range' ? { text: place.text } : {}),
        ...(place.found === 'refound' ? { foundByQuote: true } : {}),
      },
    };
  }
  const position = {
    found: place.found,
    ...(place.how ? { how: place.how, similarity: place.similarity } : {}),
    ...(place.found !== 'lost'
      ? {
          ...(thread.kind === 'range' ? { text: place.text } : {}),
          matchesQuote: place.matches,
          headings: place.headings,
          ...(place.block
            ? full
              ? { block: place.block.ordinal, paragraph: place.block.text }
              : { block: place.block.ordinal }
            : {}),
        }
      : {}),
  };
  return {
    position,
    ...(full && context
      ? {
          context: {
            before: context.prefix,
            after: context.suffix,
            headings: context.headings,
            block: context.block.ordinal,
            paragraph: context.block.text,
          },
        }
      : {}),
  };
}

const kindOf = (thread: ThreadView) => (thread.scope === 'note' ? 'note' : thread.kind);

function agentThread(thread: ThreadView): Record<string, unknown> {
  return {
    threadId: thread.id,
    status: thread.status,
    kind: kindOf(thread),
    quote: thread.quote,
    ...(thread.orphaned ? { orphaned: true } : {}),
    ...agentPlace(thread, true),
    created: iso(thread.created),
    ...(thread.target ? { sentTo: thread.target.label } : {}),
    ...(thread.delivery ? { delivery: thread.delivery.state } : {}),
    ...(thread.resolvedBy
      ? { resolvedBy: thread.resolvedBy.label, resolvedAt: iso(thread.resolvedAt) }
      : {}),
    comments: thread.comments.map((comment) => ({
      id: comment.id,
      author: comment.author.label,
      authorKind: comment.author.kind === 'agent' ? 'agent' : 'person',
      body: comment.body,
      at: iso(comment.at),
      ...(comment.edited ? { edited: iso(comment.edited) } : {}),
      ...(comment.removed ? { removed: true } : {}),
    })),
  };
}

function agentThreadSummary(thread: ThreadView): Record<string, unknown> {
  const last = thread.comments.at(-1);
  return {
    threadId: thread.id,
    status: thread.status,
    kind: kindOf(thread),
    quote: thread.quote,
    ...(thread.orphaned ? { orphaned: true } : {}),
    ...agentPlace(thread, false),
    created: iso(thread.created),
    comments: thread.comments.length,
    ...(last
      ? {
          last: {
            author: last.author.label,
            authorKind: last.author.kind === 'agent' ? 'agent' : 'person',
            at: iso(last.edited ?? last.at),
          },
        }
      : {}),
    ...(thread.target ? { sentTo: thread.target.label } : {}),
    ...(thread.delivery ? { delivery: thread.delivery.state } : {}),
  };
}

function threadOutcome(body: {
  noteId: string;
  title?: string;
  thread: ThreadView | null;
  changed?: boolean;
  commentId?: string;
  occurrences?: number;
}): LocalToolOutcome {
  return {
    data: {
      noteId: body.noteId,
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.changed !== undefined ? { changed: body.changed } : {}),
      ...(body.commentId ? { commentId: body.commentId } : {}),
      ...(body.occurrences !== undefined ? { occurrences: body.occurrences } : {}),
      thread: body.thread ? agentThread(body.thread) : null,
    },
  };
}

/**
 * The five comment tools (A775, A1064), with the names and arguments the deleted server gave
 * them: "sent to me" means sent to this agent's writer.
 */
export function commentToolDefinitions(): readonly ToolSpec[] {
  return withPull<ToolSpec>([
    {
      name: 'list_comment_threads',
      title: 'List comment threads',
      description:
        'List comment threads: on one note (id), or across the notes. ' +
        'The user comments on a passage or a point of a note, often to ask you for something ("make this tighter"); you can reply, resolve, and start threads of your own (for example to review passages). ' +
        'status is open by default; resolved threads are kept for good. sentToMe lists the threads the user sent to you (to this agent, across notes). ' +
        'On one note threads on the note as a whole (kind "note") come first, then the rest in the order of the text, orphans last (their text was deleted; the quote stays). ' +
        'Each says where it is now (position: the text there, whether it still matchesQuote, the headings it is under, its block number; for an orphan, whether it was found again by its text and how). ' +
        'On a page, a thread on lines of one of its files or on an element of it says so in on: file, lines (first and last, now) or linesDeleted, element (its CSS selector and text) and where (as the app words it). ' +
        'Each thread is a summary (its quote, state, how many comments and who wrote the last): read one with read_comment_thread for its comments.',
      inputSchema: object({
        id: { ...THREAD_NOTE, description: 'Only this note’s threads (all notes without it).' },
        status: THREAD_STATUS,
        sentToMe: {
          type: 'boolean',
          description: 'Only threads the user sent to you (across notes).',
        },
      }),
      write: false,
      annotations: { ...READ, title: 'List comment threads' },
      route: { note: true },
      spans: true,
      handler: (notebook, args) => {
        const id = args['id'] as string | undefined;
        const status = (args['status'] as StatusFilter | undefined) ?? 'open';
        if (id !== undefined && args['sentToMe'] !== true) {
          const listed = notebook.noteThreads(id, status);
          const data = {
            noteId: id,
            title: listed.title,
            status: listed.status,
            threads: listed.threads.map(agentThreadSummary),
          };
          return { data, text: [JSON.stringify(data), READ_HINT] };
        }
        const listed = notebook.allThreads({
          status,
          sentToMe: args['sentToMe'] === true,
          ...(id !== undefined ? { noteId: id } : {}),
        });
        const data = {
          status: listed.status,
          threads: listed.threads.map((thread) => ({ ...thread, updated: iso(thread.updated) })),
        };
        return { data, text: [JSON.stringify(data), READ_HINT] };
      },
      merge: ({ ok, skipped }) => {
        const threads = ok
          .flatMap((answer) => named(answerList(answer, 'threads'), answer.notebook.name) as Args[])
          .sort((a, b) => stamp(b['updated']).localeCompare(stamp(a['updated'])));
        const merged = { status: answerData(ok[0]!)['status'], threads };
        const first = ok[0]!.outcome;
        const hint = 'text' in first ? first.text?.slice(1) : undefined;
        return withSkipped(
          { data: merged, text: [JSON.stringify(merged), ...(hint ?? [])] },
          skipped,
        );
      },
    },
    {
      name: 'read_comment_thread',
      title: 'Read a comment thread',
      description:
        'Read one thread with all its comments, each naming its author (the user, or an agent). ' +
        'The quote is the text the thread is on (kind "note": the note as a whole, no quote). ' +
        'position is where it is now: text (a range’s text there now), matchesQuote, headings (outermost first), block (the nth block of text) and paragraph (that block’s text now); ' +
        'found is "anchor", or for a thread whose text was deleted "refound" (found again by its quote and the text around it; how: exact, exact-context, fuzzy or context, with similarity) or "lost". ' +
        'context is where it was when it was made: the text just before and after it, its headings, block and paragraph then. read_note gives the whole note. ' +
        'On a page, on gives a thread’s file, its lines now (or linesDeleted) and their text, or its element (CSS selector and text, as picked on the page); change the page with edit_page_file. ' +
        'Reading a thread the user sent to you tells them you have seen it.',
      inputSchema: object({ id: THREAD_NOTE, threadId: THREAD }, ['id', 'threadId']),
      write: false,
      writesLock: true,
      annotations: { ...READ, title: 'Read a comment thread' },
      route: { note: true },
      handler: (notebook, args) =>
        threadOutcome(notebook.readCommentThread(args['id'] as string, args['threadId'] as string)),
    },
    {
      name: 'create_comment_thread',
      title: 'Start a comment thread',
      description:
        'Start a thread on a note, attributed to you, e.g. a review comment on a passage. ' +
        'quote is a passage of the note as read_note shows it, leaving out formatting such as ** or ` (a link may be [[Bob]] or its label, Bob; a line break between blocks); ' +
        'occurrence picks the 1st, 2nd… place it occurs (default 1). Without a quote the thread is on the note as a whole. ' +
        'A comment never changes the note: edit with the edit tools, then reply in the thread.',
      inputSchema: object(
        {
          id: THREAD_NOTE,
          body: COMMENT_BODY,
          quote: { type: 'string', maxLength: 2000, description: 'The passage the thread is on.' },
          occurrence: {
            type: 'integer',
            minimum: 1,
            description: 'Which occurrence of quote (1st, 2nd…); default 1.',
          },
        },
        ['id', 'body'],
      ),
      write: true,
      annotations: { ...WRITE, title: 'Start a comment thread' },
      route: { note: true },
      handler: (notebook, args) =>
        threadOutcome(
          notebook.changeComments(args['id'] as string, {
            op: 'create',
            body: args['body'] as string,
            ...(args['quote'] !== undefined ? { quote: args['quote'] as string } : {}),
            ...(args['occurrence'] !== undefined
              ? { occurrence: args['occurrence'] as number }
              : {}),
          }),
        ),
    },
    {
      name: 'reply_to_comment_thread',
      title: 'Reply in a comment thread',
      description:
        'Reply in a thread, attributed to you: say what you did, or ask what you need. ' +
        'The user sees the reply in the note once it syncs. Change the note itself with the edit tools (replace_text, update_section…), which are attributed and revertible.',
      inputSchema: object({ id: THREAD_NOTE, threadId: THREAD, body: COMMENT_BODY }, [
        'id',
        'threadId',
        'body',
      ]),
      write: true,
      annotations: { ...WRITE, title: 'Reply in a comment thread' },
      route: { note: true },
      handler: (notebook, args) =>
        threadOutcome(
          notebook.changeComments(args['id'] as string, {
            op: 'reply',
            threadId: args['threadId'] as string,
            body: args['body'] as string,
          }),
        ),
    },
    {
      name: 'resolve_comment_thread',
      title: 'Resolve a comment thread',
      description:
        'Mark a thread resolved once what it asks is done. It is kept, behind the Resolved filter, and the user can reopen it.',
      inputSchema: object({ id: THREAD_NOTE, threadId: THREAD }, ['id', 'threadId']),
      write: true,
      annotations: { ...WRITE, idempotentHint: true, title: 'Resolve a comment thread' },
      route: { note: true },
      handler: (notebook, args) =>
        threadOutcome(
          notebook.changeComments(args['id'] as string, {
            op: 'status',
            threadId: args['threadId'] as string,
            status: 'resolved',
          }),
        ),
    },
  ]);
}
