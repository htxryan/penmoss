/**
 * Templates and Note Composer in the note's page (PEN-363, PEN-373), as the Mac's
 * `apps/web/src/templates` and `apps/web/src/composer` do them: a template filled (core's
 * placeholders, then the plugins on, which may ask questions the app shows) and put in at the
 * caret, or into a new note; a folder's template chosen by a plugin; Extract to New Note…; and the
 * Links tab's Outgoing Links, with Link and Create. Messages: `composer-protocol.ts`.
 */
import type { LinkResolver } from '@penmoss/core';
import type { Property, PropertyValue } from '@penmoss/core/properties';
import { schema } from '@penmoss/core/schema';
import { clockIn, fillNoteTemplate, hasPlaceholder, newNoteTitle } from '@penmoss/core/templates';
import { displayTitle } from '@penmoss/core/titles';
import {
  extractedBody,
  extractTarget,
  insertTemplate,
  linkMentions,
  mentionMatcher,
  outgoingOf,
  pointLinks,
  replaceExtracted,
  type ExtractTarget,
} from '@penmoss/editor';
import { initNote, isoWithOffset, readTitle, setTitle } from '@penmoss/model/note';
import {
  applyTemplateToNote,
  mergeTemplateMeta,
  templateBody,
  writeBody,
} from '@penmoss/model/templates';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import { fillWithTemplatePlugins, folderTemplateOf, type TemplatePlugin } from '@penmoss/plugins';
import { ulid } from '@penmoss/core/ids';
import type { Editor } from '@tiptap/core';
import { toBase64 } from 'lib0/buffer';
import type { ComposerToEditor, TemplatePayload } from './composer-protocol';
import type { FromEditor } from './from-editor';
import type { OpenNote } from './host-support';
import { BRIDGE_VERSION, type DirectoryEntry, type NewNote } from './protocol-basics';

/** How long typing must pause before Outgoing Links is sent again. */
const OUTGOING_DELAY_MS = 300;

type MentionMatcher = ReturnType<typeof mentionMatcher>;

export interface ComposerHooks {
  readonly current: () => OpenNote | null;
  readonly editable: (noteId: string) => Editor | null;
  readonly post: (message: FromEditor) => void;
  readonly notice: (noteId: string, message: string) => void;
  readonly links: () => LinkResolver;
  readonly notes: () => readonly DirectoryEntry[];
  readonly templatePlugins: () => TemplatePlugin[];
  readonly timeZone: () => string;
  readonly now: () => Date;
  /** Makes a note titled `title`, filed beside `from` (a link's note); its id. */
  readonly createNote: (from: string, title: string) => string | null;
  /** The page's notes list gains one, so its links show its title at once. */
  readonly known: (entry: DirectoryEntry) => void;
}

const propertiesOf = (record: Readonly<Record<string, unknown>>): Property[] =>
  Object.entries(record).map(([name, value]) => ({ name, value: value as PropertyValue }));

export class PageComposer {
  private nextRequest = 1;
  private readonly answering = new Map<
    number,
    (answers: Readonly<Record<string, string>> | null) => void
  >();
  private extracting: {
    request: number;
    noteId: string;
    target: ExtractTarget;
    doc: unknown;
  } | null = null;
  private outgoing: { noteId: string; off: () => void } | null = null;
  private matcher: { key: string; matcher: MentionMatcher } | null = null;

  constructor(private readonly hooks: ComposerHooks) {}

  handle(message: ComposerToEditor): void {
    switch (message.type) {
      case 'insertTemplate':
        void this.insertTemplate(message.noteId, message.template, message.fresh);
        return;
      case 'folderTemplate':
        void this.folderTemplate(message.noteId, message.folder, message.templates);
        return;
      case 'templateAnswers': {
        const answer = this.answering.get(message.request);
        this.answering.delete(message.request);
        answer?.(message.answers);
        return;
      }
      case 'extract':
        this.extract(message.noteId);
        return;
      case 'extractTo':
        this.extractTo(message);
        return;
      case 'outgoing':
        this.watchOutgoing(message.noteId);
        return;
      case 'linkMention':
        this.linkMention(message.noteId, message.target);
        return;
      case 'createLinked':
        this.createLinked(message.noteId, message.title);
        return;
    }
  }

  /** The note closed, or another opened: questions go unanswered, Outgoing Links stops. */
  close(): void {
    for (const answer of this.answering.values()) answer(null);
    this.answering.clear();
    this.extracting = null;
    this.outgoing?.off();
    this.outgoing = null;
  }

  private ask(noteId: string): Parameters<typeof fillWithTemplatePlugins>[2] {
    return (plugin, questions) =>
      new Promise((resolve) => {
        const request = this.nextRequest++;
        this.answering.set(request, resolve);
        this.hooks.post({
          v: BRIDGE_VERSION,
          type: 'templateQuestions',
          noteId,
          request,
          plugin,
          questions: questions.map(({ name, label, value }) => ({ name, label, value })),
        });
      });
  }

  private problem(noteId: string) {
    return (plugin: string, text: string) =>
      this.hooks.notice(noteId, `${plugin} couldn’t fill in the template: ${text}`);
  }

  /** Puts a template in at the caret, or (`fresh`) makes the new note's text and title from it. */
  private async insertTemplate(
    noteId: string,
    template: TemplatePayload,
    fresh: boolean,
  ): Promise<void> {
    const open = this.hooks.current();
    if (!open || open.noteId !== noteId || !this.hooks.editable(noteId)) return;
    const doc = open.replica.doc;
    const clock = clockIn(this.hooks.timeZone(), this.hooks.now());
    let title = readTitle(doc).trim();
    const naming = fresh && !title && hasPlaceholder(template.title);
    if (naming) title = newNoteTitle(template.title, { clock, title: '' });
    const core = fillNoteTemplate(template.markdown, { clock, title });
    const filled = await fillWithTemplatePlugins(
      this.hooks.templatePlugins(),
      { markdown: core, title, folder: null },
      this.ask(noteId),
      this.problem(noteId),
    );
    const editor = this.hooks.editable(noteId);
    if (!filled || !editor || this.hooks.current() !== open) return;
    const meta = { tags: template.tags, properties: propertiesOf(template.properties) };
    if (naming) setTitle(doc, title);
    if (fresh && editor.state.doc.textContent.trim() === '') {
      const { cursor } = applyTemplateToNote(doc, filled.markdown, meta, this.hooks.links());
      if (cursor !== null) editor.commands.setTextSelection(cursor);
      editor.commands.focus();
      return;
    }
    const body = templateBody(filled.markdown, this.hooks.links());
    if (body) insertTemplate(editor, body.toJSON());
    mergeTemplateMeta(doc, meta);
  }

  /** A new note in a folder: a plugin may pick the folder's template, which the app then sends. */
  private async folderTemplate(
    noteId: string,
    folder: string,
    templates: Parameters<typeof folderTemplateOf>[2],
  ): Promise<void> {
    const id = await folderTemplateOf(
      this.hooks.templatePlugins(),
      folder,
      templates,
      (plugin, text) => this.hooks.notice(noteId, `${plugin} couldn’t choose a template: ${text}`),
    );
    if (id) this.hooks.post({ v: BRIDGE_VERSION, type: 'templateWanted', noteId, templateId: id });
  }

  /** What Extract would take: the selection, or the heading's section at the caret. */
  private extract(noteId: string): void {
    const editor = this.hooks.editable(noteId);
    const target = editor ? extractTarget(editor.state) : null;
    if (!editor || !target) {
      this.extracting = null;
      this.hooks.post({ v: BRIDGE_VERSION, type: 'extract', noteId, request: null, title: null });
      return;
    }
    const request = this.nextRequest++;
    this.extracting = { request, noteId, target, doc: editor.state.doc };
    this.hooks.post({ v: BRIDGE_VERSION, type: 'extract', noteId, request, title: target.title });
  }

  private extractTo(message: Extract<ComposerToEditor, { type: 'extractTo' }>): void {
    const pending = this.extracting;
    const editor = this.hooks.editable(message.noteId);
    if (!pending || pending.request !== message.request || !editor) return;
    this.extracting = null;
    if (editor.state.doc !== pending.doc) {
      this.hooks.notice(message.noteId, 'The note changed: extract it again.');
      return;
    }
    const title = message.title.replace(/[\r\n]+/g, ' ').trim();
    const now = this.hooks.now();
    const id = ulid(now.getTime());
    const replica = createYjs14Replica();
    let note: NewNote;
    try {
      initNote(replica.doc, { id, created: isoWithOffset(now), kind: 'note' }, title);
      writeBody(replica.doc, schema.nodeFromJSON(extractedBody(editor.state, pending.target)));
      note = { id, title, update: toBase64(replica.encodeStateAsUpdate()) };
    } finally {
      replica.destroy();
    }
    this.hooks.known({ id, title });
    this.hooks.post({
      v: BRIDGE_VERSION,
      type: 'extracted',
      noteId: message.noteId,
      note,
      folderId: message.folderId,
    });
    replaceExtracted(editor, pending.target, { id, title }, message.leave);
    this.hooks.notice(message.noteId, `Extracted to “${title || 'Untitled'}”`);
  }

  /** Every note's names, matched at once: built again only when a title or an alias changes. */
  private matcherOf(): MentionMatcher {
    const notes = this.hooks.notes();
    const key = notes
      .map(
        (entry) => `${entry.id}\u0001${entry.title}\u0001${(entry.aliases ?? []).join('\u0001')}`,
      )
      .join('\u0000');
    if (this.matcher?.key !== key) {
      this.matcher = {
        key,
        matcher: mentionMatcher(
          notes.map((entry) => ({
            id: entry.id,
            title: entry.title,
            names: entry.aliases ?? [],
          })),
        ),
      };
    }
    return this.matcher.matcher;
  }

  private sendOutgoing(noteId: string): void {
    const open = this.hooks.current();
    const editor = open?.noteId === noteId ? open.collab?.editor : null;
    if (!editor || editor.isDestroyed) return;
    const found = outgoingOf(editor.state.doc, noteId, this.matcherOf());
    const resolve = this.hooks.links();
    const titles = new Map(
      this.hooks.notes().map((entry) => [entry.id, displayTitle(entry.title)]),
    );
    this.hooks.post({
      v: BRIDGE_VERSION,
      type: 'outgoing',
      noteId,
      links: found.links.slice(0, 500).map((link) => {
        const id = link.noteId ?? resolve.resolve(link.target);
        return { noteId: id, title: (id ? titles.get(id) : null) ?? link.target };
      }),
      mentions: found.mentions.slice(0, 500),
    });
  }

  /** The Links tab shows: its Outgoing Links now, and again each time typing pauses. */
  private watchOutgoing(noteId: string): void {
    const open = this.hooks.current();
    const editor = open?.noteId === noteId ? open.collab?.editor : null;
    if (!editor) return;
    if (this.outgoing?.noteId !== noteId) {
      this.outgoing?.off();
      let timer: ReturnType<typeof setTimeout> | null = null;
      const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => {
        if (!transaction.docChanged) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => this.sendOutgoing(noteId), OUTGOING_DELAY_MS);
      };
      editor.on('update', changed);
      this.outgoing = {
        noteId,
        off: () => {
          editor.off('update', changed);
          if (timer) clearTimeout(timer);
        },
      };
    }
    this.sendOutgoing(noteId);
  }

  private linkMention(noteId: string, target: string): void {
    const editor = this.hooks.editable(noteId);
    const entry = this.hooks.notes().find((each) => each.id === target);
    if (!editor || !entry) return;
    const title = displayTitle(entry.title);
    const count = linkMentions(editor, {
      id: target,
      title: entry.title,
      names: entry.aliases ?? [],
    });
    if (count > 0) {
      this.hooks.notice(
        noteId,
        count === 1 ? `Linked “${title}”` : `Linked “${title}” ${count} times`,
      );
    }
  }

  private createLinked(noteId: string, title: string): void {
    const editor = this.hooks.editable(noteId);
    if (!editor) return;
    const id = this.hooks.links().resolve(title) ?? this.hooks.createNote(noteId, title);
    if (!id) return;
    pointLinks(editor, title, id);
    this.hooks.post({ v: BRIDGE_VERSION, type: 'openNote', noteId: id });
  }
}
