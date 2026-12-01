/**
 * The sample notes a person's first notebook starts with (PEN-211; replaces T69's single welcome
 * note, A1146): a short guide, "Welcome to Penmoss", and a note it links to, "Garden Plan". Together
 * they show what Penmoss does in a minute: a checklist to tick, a link and its backlink, a comment
 * thread, a drawing and a tag. Only the first run's new notebook gets them, on the Mac and on
 * Android: each client stores the drawing's two files as attachments, then adds these notes.
 *
 * Each note is one Yjs update (identity, title, body and, on the guide, its comment thread), as
 * the welcome note was written (T69), so a client adds it as it adds any note it made.
 */
import type * as Core from '@penmoss/core';
import { DRAWING_ALT } from '@penmoss/core/drawing';
import { docToDelta } from '@y/prosemirror';
import * as Y from '@y/y';
import { anchorForQuote, createThread, type CommentAuthor } from './comments';
import { initNote } from './note';
import { NOTE_ROOT } from './replica';

export { SAMPLE_DRAWING_SCENE, SAMPLE_DRAWING_SVG } from './sample-drawing';

export const SAMPLE_GUIDE_TITLE = 'Welcome to Penmoss';
export const SAMPLE_GARDEN_TITLE = 'Garden Plan';

/** Which client writes them: the guide names that client's keys and buttons. */
export type SamplePlatform = 'mac' | 'android';

/** The guide's line the comment is on, and the comment. */
export const SAMPLE_COMMENT_QUOTE =
  'Read the comment on this line, then reply to it or resolve it.';
export const SAMPLE_COMMENT =
  'Comments sit beside the text and stay out of the note’s markdown. Reply here, or resolve this thread once you’ve read it.';

/** Who the sample comment is from: Penmoss itself, never the person or an agent. */
export const SAMPLE_COMMENT_AUTHOR: CommentAuthor = {
  id: 'penmoss',
  kind: 'device',
  label: 'Penmoss',
};

/** What differs between the clients: where things are. */
const WORDS: Record<
  SamplePlatform,
  {
    readonly synced: string;
    readonly today: string;
    readonly newNote: string;
    readonly find: string;
    readonly more: readonly string[];
  }
> = {
  mac: {
    synced: 'synced by this Mac’s git',
    today: 'Open today’s note in your journal: ⌘D.',
    newNote: 'Make a note of your own: ⌥⌘N.',
    find: '**Find anything:** ⌘⇧F searches every open notebook; ⌘K runs any command.',
    more: [
      '- **Folders:** right-click in the sidebar for New Folder, Move, Duplicate and more.',
      '- **Agents:** Claude and other agents can read and write your notes too: see Settings → Agents.',
    ],
  },
  android: {
    synced: 'synced by this phone',
    today: 'Open today’s note: **Today** on the home screen.',
    newNote: 'Make a note of your own with the + button.',
    find: '**Find anything:** **Search** on the home screen.',
    more: [],
  },
};

/** The guide's markdown for `platform`. */
function sampleGuideMarkdown(platform: SamplePlatform): string {
  const words = WORDS[platform];
  return [
    `Your notes live in this notebook: markdown files in your own git repository, ${words.synced}. Nothing goes to a Penmoss server.`,
    '',
    '## Try These',
    '',
    `- [ ] Open [[${SAMPLE_GARDEN_TITLE}]], a note with a drawing. Its **Metadata** lists this note under Backlinks.`,
    `- [ ] ${SAMPLE_COMMENT_QUOTE}`,
    `- [ ] ${words.today}`,
    `- [ ] ${words.newNote}`,
    '',
    '## Find Your Way',
    '',
    `- ${words.find}`,
    '- **Link notes:** type `[[` and a note’s title.',
    '- **Tag notes:** type `#` and a tag, such as `#ideas`; nest them with /, such as `#work/plans`.',
    ...words.more,
    '',
    'Delete these notes whenever you like.',
    '',
  ].join('\n');
}

/** The garden note's markdown, its drawing at the attachment paths a client stored it at. */
function sampleGardenMarkdown(drawing: { readonly svg: string; readonly scene: string }) {
  return [
    `A sample note, linked from [[${SAMPLE_GUIDE_TITLE}]]. Select the drawing and choose **Edit** to change it.`,
    '',
    `[![${DRAWING_ALT}](${drawing.svg})](${drawing.scene})`,
    '',
    '## To Sow',
    '',
    '- [x] Tomatoes, in the sunny bed',
    '- [ ] Beans along the fence',
    '- [ ] Herbs by the back door',
    '',
    '#garden',
    '',
  ].join('\n');
}

export interface SampleNote {
  readonly id: string;
  readonly title: string;
  /** The whole note, as one Yjs update. */
  readonly update: Uint8Array;
}

/**
 * The two sample notes, the guide first (the note the app opens on). Their links point at each
 * other by id; the guide's comment thread is on its comment line.
 */
export function sampleNotes(
  codec: Pick<typeof Core, 'parseMarkdown'>,
  input: {
    readonly platform: SamplePlatform;
    /** `created` for both, ISO 8601 with an offset. */
    readonly created: string;
    /** When the comment was written, in ms. */
    readonly at: number;
    readonly ids: {
      readonly guide: string;
      readonly garden: string;
      readonly thread: string;
      readonly comment: string;
    };
    /** Where the drawing's files were stored (`attachments/<sha256>.svg`, `….excalidraw`). */
    readonly drawing: { readonly svg: string; readonly scene: string };
  },
): SampleNote[] {
  const { ids } = input;
  const byTitle = new Map([
    [SAMPLE_GUIDE_TITLE.toLowerCase(), ids.guide],
    [SAMPLE_GARDEN_TITLE.toLowerCase(), ids.garden],
  ]);
  const links = {
    resolve: (target: string) => byTitle.get(target.trim().toLowerCase()) ?? null,
    linkText: () => null,
  };
  const write = (id: string, title: string, markdown: string, more?: (doc: Y.Doc) => void) => {
    const parsed = codec.parseMarkdown(markdown, { links }).doc;
    parsed.check();
    const doc = new Y.Doc();
    try {
      doc.transact(() => {
        initNote(doc, { id, created: input.created, kind: 'note' }, title);
        doc.get(NOTE_ROOT).applyDelta(docToDelta(parsed));
      });
      more?.(doc);
      return { id, title, update: Y.encodeStateAsUpdate(doc) };
    } finally {
      doc.destroy();
    }
  };
  const guide = write(ids.guide, SAMPLE_GUIDE_TITLE, sampleGuideMarkdown(input.platform), (doc) => {
    const found = anchorForQuote(doc, SAMPLE_COMMENT_QUOTE);
    if ('error' in found) throw new Error('The sample guide has no comment line');
    createThread(doc, {
      id: ids.thread,
      anchor: found.anchor,
      quote: found.quote,
      author: SAMPLE_COMMENT_AUTHOR,
      at: input.at,
      comment: { id: ids.comment, body: SAMPLE_COMMENT },
    });
  });
  const garden = write(ids.garden, SAMPLE_GARDEN_TITLE, sampleGardenMarkdown(input.drawing));
  return [guide, garden];
}
