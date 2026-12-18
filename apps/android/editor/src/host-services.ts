/**
 * The editor host's services for the open note (PEN-186, split from `host.ts`): its counts, its
 * pictures and files through the app, conflict copies, the theme and its preview, the phone's
 * notes for wikilinks and new notes made from a link.
 */
import {
  attachmentPath,
  filePath,
  IMAGE_TYPES,
  MAX_ATTACHMENT_BYTES,
  parseAttachmentPath,
  sha256Hex,
  SNIFF_BYTES,
  sniffFileType,
  sniffImageType,
} from '@penmoss/core/attachments';
import { ulid } from '@penmoss/core/ids';
import { aliasHit } from '@penmoss/core/aliases';
import { parseNoteKey } from '@penmoss/core/keys';
import { baseCandidates } from '@penmoss/core/links';
import {
  createCollabEditor,
  noteExtensions,
  type FileServices,
  type ImageServices,
  type LinkServices,
  type NoteCandidate,
} from '@penmoss/editor';
import { docText, textStats } from '@penmoss/model/stats';
import { NOTE_ROOT } from '@penmoss/model/replica';
import { initNote, isoWithOffset, readTitle } from '@penmoss/model/note';
import { conflictCopy } from '@penmoss/model/records';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import {
  applyThemeTo,
  builtInTheme,
  fontVariables,
  parseTheme,
  type Theme,
} from '@penmoss/ui/theme';
import type { Editor } from '@tiptap/core';
import * as Y from '@y/y';
import { toBase64 } from 'lib0/buffer';
import {
  BRIDGE_VERSION,
  MAX_FILE_NAME,
  MAX_HEADING_CHARS,
  type CopyFailure,
  type CopyInto,
  type DirectoryEntry,
  type FileAction,
  type FileEntry,
  type FromEditor,
  type NewNote,
  type StoredUpdate,
  type NoteFieldValue,
  type TextCounts,
} from './protocol';
import {
  ATTACHMENT_URL_PREFIX,
  bodyOf,
  completeDoc,
  COUNT_DELAY_MS,
  displayTitle,
  FILE_INFO_MS,
  type FileInfo,
  holdsNothing,
  MAX_REMOTE_URL,
  type OpenNote,
  PREVIEW_HTML,
  PREVIEW_NOTE_ID,
  PREVIEW_TITLE,
  REMOTE_PICTURE_PATH,
  SELECTION_COUNT_MS,
  STORE_PICTURE_MS,
} from './host-support';
import { HostBase } from './host-base';
import { androidBlocks, type AndroidBlocks } from './blocks';
import { androidEditorPlugins, type AndroidEditorPlugins } from './editor-plugins';
import { AndroidFrames } from './frame-signer';
import type { ToPlugin } from './plugin-protocol';
import { FrameHost } from '@penmoss/plugin-runner/host';
import { followTheme, frameTheme } from '@penmoss/plugins/frame';
import { COLOUR_TOKENS } from '@penmoss/ui/theme';
import { fromBase64 } from 'lib0/buffer';

const COLOURS = COLOUR_TOKENS.flatMap((token) => token.css);

export abstract class HostServices extends HostBase {
  /** Blocks' source files asked of the app, by path (PEN-189; PEN-296 T10). */
  protected readonly scenes = new Map<string, Array<(data: string | null) => void>>();

  /** Block editors' frames (P12): made here, served by the app at the runner's origin. */
  private readonly frames = new AndroidFrames((message) => this.postPlugin(message));
  private frameHost: FrameHost | null = null;

  /** The page's frame host, made the first time a block's editor opens; frames follow the theme. */
  private framesHost(): FrameHost {
    if (this.frameHost) return this.frameHost;
    const made = new FrameHost(window);
    this.frameHost = made;
    followTheme(document.documentElement, COLOURS, (theme) => made.broadcast('theme', theme));
    return made;
  }

  /**
   * Plugin blocks (PEN-296 T10), drawings among them (PEN-189): each in its plugin's editor over
   * the open note, under the note screen's drawing bar; the source comes from the app and both
   * files go back to it as any file does.
   */
  protected readonly pluginBlocks: AndroidBlocks = androidBlocks({
    source: (link) => {
      const noteId = this.current?.noteId;
      // The note may link it from a folder (`../attachments/…`); the app keeps it at the top.
      const found = parseAttachmentPath(link);
      if (!noteId || !found) return Promise.resolve(null);
      const path = `attachments/${found.sha256}.${found.ext}`;
      return new Promise<Uint8Array | null>((resolve) => {
        const answer = (data: string | null) => {
          clearTimeout(timer);
          resolve(data === null ? null : fromBase64(data));
        };
        const timer = setTimeout(() => {
          // Given up: a late answer finds nothing waiting.
          const waiting = this.scenes.get(path)?.filter((each) => each !== answer) ?? [];
          if (waiting.length) this.scenes.set(path, waiting);
          else this.scenes.delete(path);
          resolve(null);
        }, STORE_PICTURE_MS);
        const waiting = this.scenes.get(path) ?? [];
        waiting.push(answer);
        this.scenes.set(path, waiting);
        if (waiting.length === 1) {
          this.post({ v: BRIDGE_VERSION, type: 'drawingScene', noteId, path });
        }
      });
    },
    store: async (bytes, name) => {
      const noteId = this.current?.noteId;
      if (!noteId) throw new Error('the note has closed');
      const stored = await this.files(noteId).addFile?.(new File([bytes], name));
      if (!stored) throw new Error('files cannot be added here');
      return stored.path;
    },
    shown: (state) => this.post({ v: BRIDGE_VERSION, type: 'drawing', ...state }),
    notice: (message) => this.notice(this.current?.noteId ?? null, message),
    openLink: (url, pluginId) => {
      const noteId = this.current?.noteId;
      if (noteId) this.postPlugin({ v: 1, type: 'ui', noteId, action: 'openLink', url, pluginId });
    },
    platform: {
      host: () => this.framesHost(),
      sign: this.frames.sign,
      theme: () => frameTheme(document.documentElement, COLOURS),
      attachment: () => Promise.resolve(null),
    },
    get document() {
      return document;
    },
  });

  /**
   * Plugin API 2 (PEN-367, PEN-364, PEN-361): the plugins' service frames, unseen in this page,
   * for the editor's suggesters and the Block menu's plugin actions.
   */
  protected readonly editorPlugins: AndroidEditorPlugins = androidEditorPlugins({
    platform: {
      host: () => this.framesHost(),
      sign: this.frames.sign,
      theme: () => frameTheme(document.documentElement, COLOURS),
      attachment: () => Promise.resolve(null),
    },
    get document() {
      return document;
    },
    notice: (message) => this.notice(this.current?.noteId ?? null, message),
  });

  protected override handlePlugin(message: ToPlugin): void {
    if (message.type === 'blockPlugins') {
      this.editorPlugins.setPlugins(message.plugins, message.timeZone);
      // Key links follow the Note Keys plugin (PEN-389): the notes draw them again.
      for (const listener of this.linkListeners) listener();
      this.scheduleState();
    }
    if (message.type === 'frameReady') this.frames.ready(message.id);
    else if (message.type === 'blockPlugins' && this.pluginBlocks.setPlugins(message.plugins)) {
      // The open note's pictures are drawn again: a block's picture is its plugin's block
      // while that is on, a plain picture otherwise.
      const view = this.current?.collab?.editor.view;
      if (view && !view.isDestroyed) {
        // New functions for the same views: ProseMirror makes every node view again.
        const views = Object.entries(view.props.nodeViews ?? {}).map(
          ([name, make]) => [name, (...args: Parameters<typeof make>) => make(...args)] as const,
        );
        view.setProps({ nodeViews: Object.fromEntries(views) });
      }
    }
  }

  /** The note's keys go to a block's editor while it is open over the note. */
  protected override drawingShown(): boolean {
    return this.pluginBlocks.open();
  }

  /**
   * The note's counts (T40 P8, NT24), as the web's status bar takes them
   * (T41, A505): after typing pauses, the selection's shortly after it
   * changes, and sent only when they changed.
   */
  protected countWords(open: OpenNote, editor: Editor): () => void {
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The plugins' note facts (Token Count's, PEN-389), as they last answered for this text.
    let fields: readonly NoteFieldValue[] = [];
    let fieldsOf: unknown = null;
    let latest: Extract<FromEditor, { type: 'counts' }> | null = null;
    const post = (message: FromEditor) => {
      const text = JSON.stringify(message);
      if (text === this.lastCounts) return;
      this.lastCounts = text;
      this.post(message);
    };
    const count = () => {
      timer = null;
      if (this.current !== open || editor.isDestroyed) return;
      const whole = docText(editor.state.doc);
      const doc = textStats(whole);
      const { from, to } = editor.state.selection;
      const picked = from === to ? null : textStats(docText(editor.state.doc, from, to));
      const selection: TextCounts | null =
        picked && picked.characters > 0
          ? { words: picked.words, characters: picked.characters }
          : null;
      const message: FromEditor = {
        v: BRIDGE_VERSION,
        type: 'counts',
        noteId: open.noteId,
        words: doc.words,
        characters: doc.characters,
        minutes: doc.minutes,
        selection,
      };
      latest = message;
      const wanted = this.editorPlugins.noteFields();
      if (wanted.length === 0) fields = [];
      post(fields.length > 0 ? { ...message, fields } : message);
      // Ask again only when the note's text changed, not for a new selection.
      const asked = editor.state.doc;
      if (wanted.length === 0 || fieldsOf === asked) return;
      fieldsOf = asked;
      void Promise.all(
        wanted.map(async ({ key, title }) => {
          const answer = await this.editorPlugins.askNoteField(key, whole);
          return answer === null ? null : { title, text: answer };
        }),
      ).then((answers) => {
        if (this.current !== open || editor.isDestroyed || editor.state.doc !== asked) return;
        fields = answers.filter((each): each is NoteFieldValue => each !== null);
        if (latest) post(fields.length > 0 ? { ...latest, fields } : latest);
      });
    };
    const later = (ms: number) => () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(count, ms);
    };
    const onUpdate = later(COUNT_DELAY_MS);
    const onSelection = later(SELECTION_COUNT_MS);
    timer = setTimeout(count, 0);
    editor.on('update', onUpdate);
    editor.on('selectionUpdate', onSelection);
    // A plugin turned on or off asks again: its fact comes or goes.
    const offPlugins = this.editorPlugins.services.subscribe(() => {
      fieldsOf = null;
      later(0)();
    });
    return () => {
      offPlugins();
      editor.off('update', onUpdate);
      editor.off('selectionUpdate', onSelection);
      if (timer !== null) clearTimeout(timer);
    };
  }

  /** Pictures the app stored from the photo picker, at the selection (A304). */
  protected insertImages(noteId: string, paths: readonly string[]): void {
    const editor = this.editableEditor(noteId);
    if (!editor) return;
    const type = editor.schema.nodes['image'];
    if (!type) return;
    const { view } = editor;
    for (const path of paths) {
      const image = type.create({ src: path, alt: '' });
      view.dispatch(view.state.tr.replaceSelectionWith(image).scrollIntoView());
    }
    view.focus();
  }

  /**
   * Files the app stored from the document picker (ED12), at the selection:
   * a picture as a picture, anything else as a chip with its name, as the
   * web's `insertFiles` does.
   */
  protected insertFileEntries(noteId: string, files: readonly FileEntry[]): void {
    const editor = this.editableEditor(noteId);
    if (!editor || this.current?.sourceOff) return;
    const { image, attachment } = editor.schema.nodes;
    if (!image || !attachment) return;
    const pictures = new Set<string>(Object.values(IMAGE_TYPES));
    const { view } = editor;
    for (const file of files) {
      const ext = parseAttachmentPath(file.path)?.ext ?? '';
      const node = pictures.has(ext)
        ? image.create({ src: file.path, alt: '' })
        : attachment.create({ href: file.path, name: file.name || 'File' });
      view.dispatch(view.state.tr.replaceSelectionWith(node).scrollIntoView());
    }
    view.focus();
  }

  /**
   * Edits kept apart from a note become a copy of it (A1735, A306): what they
   * were made on with the edits applied, as a new note with fresh Yjs items,
   * exactly as the web app saves one. It fails closed (A309): edits that build
   * on something they were not sent are never copied without it, since the
   * copy would silently lack them; the app keeps them instead. Edits that
   * change nothing a copy would show make no copy. And when a copy of earlier
   * edits of the same copy exists and still shows exactly those, the new ones
   * are merged into it rather than making another.
   */
  protected copyConflicts(
    noteId: string,
    base: readonly StoredUpdate[],
    edits: readonly StoredUpdate[],
    into: CopyInto | undefined,
  ): void {
    const replaces = edits.map((stored) => stored.id);
    const failed = (reason: CopyFailure) =>
      this.post({ v: BRIDGE_VERSION, type: 'copyFailed', noteId, reason, replaces });
    let full: Y.Doc | null = null;
    let before: Y.Doc | null = null;
    try {
      full = completeDoc([...base, ...edits]);
      if (!full) return failed('incomplete');
      before = completeDoc(base);
      const unchanged =
        before !== null && bodyOf(before) === bodyOf(full) && readTitle(before) === readTitle(full);
      if (holdsNothing(full) || unchanged) return failed('empty');
      const merged = into && before ? this.mergeIntoCopy(into, before, full) : null;
      if (merged) {
        this.post({
          v: BRIDGE_VERSION,
          type: 'conflictCopy',
          noteId,
          note: merged,
          replaces,
          merged: true,
        });
        return;
      }
      const record = conflictCopy(Y.encodeStateAsUpdate(full), { now: this.now() });
      this.post({
        v: BRIDGE_VERSION,
        type: 'conflictCopy',
        noteId,
        note: { id: record.noteId, title: record.title ?? '', update: toBase64(record.update) },
        replaces,
      });
    } catch {
      failed('unreadable');
    } finally {
      full?.destroy();
      before?.destroy();
    }
  }

  /**
   * The edit that brings an existing conflict copy up to `full`, when the copy
   * still shows exactly what it was made from (`before`); null otherwise. The
   * body is replaced in one transaction on the copy's own items, so it merges
   * with anything the server has of the copy.
   */
  protected mergeIntoCopy(into: CopyInto, before: Y.Doc, full: Y.Doc): NewNote | null {
    const copy = completeDoc(into.updates);
    if (!copy) return null;
    try {
      if (bodyOf(copy) !== bodyOf(before)) return null;
      const known = Y.encodeStateVector(copy);
      copy.transact(() => {
        const body = copy.get(NOTE_ROOT);
        body.delete(0, body.length);
        body.applyDelta(full.get(NOTE_ROOT).toDeltaDeep());
      });
      return {
        id: into.noteId,
        title: readTitle(copy),
        update: toBase64(Y.encodeStateAsUpdate(copy, known)),
      };
    } finally {
      copy.destroy();
    }
  }

  /**
   * The theme editor's preview (T40 P1b, A418): the sample note in the real editor, so the
   * preview is the note's own stylesheet. Its document is made here and never leaves: no
   * update, title or state is sent to the app, and nothing can be typed.
   */
  protected preview(): void {
    this.close();
    const replica = createYjs14Replica();
    initNote(replica.doc, {
      id: PREVIEW_NOTE_ID,
      created: isoWithOffset(this.now()),
      kind: 'note',
    });
    const { title, body, root } = this.elements;
    title.value = PREVIEW_TITLE;
    title.readOnly = true;
    this.fitTitle();
    const open: OpenNote = {
      noteId: PREVIEW_NOTE_ID,
      replica,
      collab: null,
      flush: () => undefined,
      sendText: () => undefined,
      held: [],
      holdTimer: null,
      sourceOff: null,
      teardown: () => {
        open.collab?.destroy();
        body.replaceChildren();
        replica.destroy();
      },
    };
    this.current = open;
    open.collab = createCollabEditor({
      element: body,
      extensions: noteExtensions({
        links: this.links(PREVIEW_NOTE_ID),
        images: this.images(PREVIEW_NOTE_ID),
        symbols: this.symbolSource,
      }),
      replica,
    });
    const { editor } = open.collab;
    editor.commands.setContent(PREVIEW_HTML);
    editor.setEditable(false);
    editor.view.dom.setAttribute('aria-label', 'Theme preview');
    root.dataset['preview'] = 'true';
    root.hidden = false;
  }

  /** Shows the theme the app resolved (A305); a built-in comes from this build's own copy. */
  protected applyTheme(raw: Readonly<Record<string, unknown>>, variant: 'light' | 'dark'): void {
    const theme: Theme | null = builtInTheme(raw['id']) ?? parseTheme(raw)?.theme ?? null;
    if (!theme) {
      this.fail(null, 'The app sent a theme this editor cannot read');
      return;
    }
    this.theme = { theme, variant };
    this.applyAppearance();
  }

  /**
   * The theme, then the person's fonts over it (T51, A944): the theme's own fonts come back
   * when a font goes back to Theme Default, so each change lays both again.
   */
  protected applyAppearance(): void {
    const root = this.elements.root.ownerDocument.documentElement;
    if (this.theme) applyThemeTo(root, this.theme.theme, this.theme.variant);
    if (!this.fonts) return;
    for (const [name, value] of Object.entries(fontVariables(this.fonts)))
      root.style.setProperty(name, value);
  }

  /** The phone's notes for wikilinks (A303): titles change in every open link at once. */
  protected setDirectory(notes: readonly DirectoryEntry[]): void {
    this.notes = notes;
    this.notesById = new Map(notes.map((entry) => [entry.id, entry]));
    for (const listener of [...this.linkListeners]) listener();
  }

  /**
   * Wikilinks (T16) from the phone's note list (A303). A note made from a
   * link is created here, like the web app does, and handed to the app to
   * store, upload and file beside this one.
   */
  protected links(noteId: string): LinkServices {
    return {
      noteId,
      title: (id) => {
        const entry = this.notesById.get(id);
        return entry ? displayTitle(entry.title) : null;
      },
      search: (query, limit): readonly NoteCandidate[] => {
        const others = this.notes.filter((entry) => entry.id !== noteId);
        const qUpper = query.trim().toUpperCase();
        // Keys find and label notes only while the Note Keys plugin is on (PEN-389).
        const keys = this.editorPlugins.features().has('noteKeys');
        const keyMatches =
          qUpper && keys
            ? others.filter((entry) => entry.key && entry.key.startsWith(qUpper)).slice(0, limit)
            : [];
        const seen = new Set(keyMatches.map((entry) => entry.id));
        // A note's other names (PEN-365), as the web's `[[` offers them.
        const aliasMatches: { entry: DirectoryEntry; alias: string }[] = [];
        if (query.trim()) {
          for (const entry of others) {
            if (seen.has(entry.id) || aliasMatches.length + keyMatches.length >= limit) continue;
            const alias = entry.aliases ? aliasHit(entry.aliases, query) : null;
            if (alias) aliasMatches.push({ entry, alias });
          }
        }
        for (const { entry } of aliasMatches) seen.add(entry.id);
        const titleMatches = this.matcher.filter(
          others.filter((entry) => !seen.has(entry.id)),
          query,
          (entry) =>
            keys && entry.key
              ? `${entry.key} ${displayTitle(entry.title)}`
              : displayTitle(entry.title),
          Math.max(0, limit - keyMatches.length - aliasMatches.length),
        );
        const candidate = (entry: DirectoryEntry, alias?: string): NoteCandidate => ({
          id: entry.id,
          title: displayTitle(entry.title),
          ...(keys && entry.key ? { key: entry.key } : {}),
          ...(entry.folder ? { detail: entry.folder } : {}),
          ...(alias ? { alias } : {}),
        });
        return [
          ...keyMatches.map((entry) => candidate(entry)),
          ...aliasMatches.map(({ entry, alias }) => candidate(entry, alias)),
          ...titleMatches.map((entry) => candidate(entry)),
        ];
      },
      // `![[` offers bases too, named as an embed finds them (PEN-375 B7), as the web does.
      searchBases: (query, limit) => {
        const bases = this.baseDirectory.map((base) => ({
          title: displayTitle(base.title),
          folder: base.path ? base.path.slice(base.path.lastIndexOf('/') + 1) : null,
          path: base.path ? `${base.path}/${displayTitle(base.title)}` : null,
        }));
        return baseCandidates(
          bases,
          this.matcher.filter(bases, query, (base) => base.title, limit),
        );
      },
      // Bare keys link while the Note Keys plugin is on here (PEN-389).
      hasKeys: () =>
        this.editorPlugins.features().has('noteKeys') && this.notes.some((entry) => !!entry.key),
      resolveKey: (rawKey) => {
        const parsed = parseNoteKey(rawKey);
        if (!parsed) return null;
        if (!this.editorPlugins.features().has('noteKeys')) return null;
        const matches = this.notes.filter((entry) => entry.key === parsed.key);
        if (matches.length === 0) return null;
        const first = matches[0]!;
        return {
          id: first.id,
          title: displayTitle(first.title),
          ...(matches.length > 1 ? { conflict: true } : {}),
        };
      },
      resolve: (title) => {
        const wanted = title.trim().toLowerCase();
        if (!wanted) return null;
        const parsedKey = parseNoteKey(title);
        if (parsedKey) {
          const byKey = this.notes.find((entry) => entry.key === parsedKey.key);
          if (byKey) return byKey.id;
        }
        return this.notes.find((entry) => entry.title.trim().toLowerCase() === wanted)?.id ?? null;
      },
      create: (title) => this.createNote(noteId, title),
      // A link to a day with no note yet opens the journal's daily note (PEN-367).
      openDay: (day) => {
        this.post({ v: BRIDGE_VERSION, type: 'openDay', noteId, day });
        return true;
      },
      // At a heading when the link names one (T40 P7, LK3): the app opens the note there.
      open: (target, heading) =>
        this.post({
          v: BRIDGE_VERSION,
          type: 'openNote',
          noteId: target,
          ...(heading?.trim() ? { heading: heading.trim().slice(0, MAX_HEADING_CHARS) } : {}),
        }),
      // `[[Title#` headings and embeds from the other note's stored updates (T40 P7, A470).
      headings: (target) => this.linked.headings(target),
      body: (target) => this.linked.body(target),
      watch: (target, listener) => this.linked.watch(target, listener),
      subscribe: (listener) => {
        this.linkListeners.add(listener);
        return () => this.linkListeners.delete(listener);
      },
    };
  }

  protected createNote(from: string, raw: string): string | null {
    const title = raw.replace(/[\r\n]+/g, ' ').trim();
    if (!title) return null;
    const now = this.now();
    const id = ulid(now.getTime());
    const replica = createYjs14Replica();
    let note: NewNote;
    try {
      initNote(replica.doc, { id, created: isoWithOffset(now), kind: 'note' }, title);
      note = { id, title, update: toBase64(replica.encodeStateAsUpdate()) };
    } finally {
      replica.destroy();
    }
    // Known at once, so the new link shows its title before the app's list catches up.
    this.setDirectory([{ id, title }, ...this.notes]);
    this.post({ v: BRIDGE_VERSION, type: 'newNote', noteId: from, note });
    return id;
  }

  /**
   * Pictures in the note (T10) through the app (A304). A pasted or dropped
   * picture is checked and hashed here and handed to the app, which stores it
   * and uploads it when it can; the note shows pictures from the app's origin,
   * where the app serves them from the phone or fetches them with its token.
   * Pictures from web addresses come through the app too (ED13; A293).
   */
  protected images(noteId: string): ImageServices {
    return {
      add: async (bytes) => {
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new Error('Pictures over 50 MB cannot be added');
        }
        const type = sniffImageType(bytes);
        if (!type) throw new Error('Only PNG, JPEG, GIF, WebP and AVIF pictures can be added');
        const sha256 = await sha256Hex(bytes);
        const path = attachmentPath(sha256, type);
        // Inserted only once the phone has it (A311): a picture the phone could not store is
        // never named by the note, and the WebView finds the file when it asks for it.
        const stored = this.waitForStore(path);
        // The message, then its bytes as the very next one (the app pairs them, A304).
        this.post({ v: BRIDGE_VERSION, type: 'attachment', noteId, path, size: bytes.byteLength });
        this.postBytes(bytes);
        if (!(await stored)) throw new Error('The picture could not be stored on this phone');
        return { path };
      },
      resolve: (src) => {
        const parsed = parseAttachmentPath(src);
        return Promise.resolve(
          parsed ? `${ATTACHMENT_URL_PREFIX}${parsed.sha256}.${parsed.ext}` : null,
        );
      },
      onError: (message) => this.notice(noteId, message),
      web: (src, now) => this.webPicture(noteId, src, now),
    };
  }

  /**
   * Files in the note (T13) through the app (T40 P8, ED12): a dropped or
   * pasted file is hashed and sniffed here and handed to the app, which checks
   * it against its path, stores it and uploads it with the pictures; it goes
   * into the note only once stored (A311). A chip's size and type come from the
   * app, and Open and Save a copy are the app's: the page never holds a file's
   * URL, and a PDF never renders in it (A293).
   */
  protected files(noteId: string): FileServices {
    const images = this.images(noteId);
    const path = (src: string) => {
      const parsed = parseAttachmentPath(src);
      return parsed ? `attachments/${parsed.sha256}.${parsed.ext}` : null;
    };
    return {
      ...images,
      addFile: async (file) => {
        const name = file.name.slice(0, MAX_FILE_NAME);
        if (file.size > MAX_ATTACHMENT_BYTES) {
          throw new Error(`“${name}” is over 50 MB, the largest file Penmoss stores`);
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const type = sniffFileType(bytes.subarray(0, SNIFF_BYTES));
        const sha256 = await sha256Hex(bytes);
        const stored = filePath(sha256, type, name);
        const done = this.waitForStore(stored);
        // The message, then its bytes as the very next one, as for a picture (A304).
        this.post({
          v: BRIDGE_VERSION,
          type: 'file',
          noteId,
          path: stored,
          name,
          size: bytes.byteLength,
        });
        this.postBytes(bytes);
        if (!(await done)) throw new Error(`“${name}” could not be stored on this phone`);
        return { path: stored };
      },
      info: (src) => {
        const asked = path(src);
        if (!asked) return Promise.resolve(null);
        return new Promise<FileInfo | null>((resolve) => {
          const timer = setTimeout(() => resolve(null), FILE_INFO_MS);
          const waiting = this.asking.get(asked) ?? [];
          waiting.push((info) => {
            clearTimeout(timer);
            resolve(info);
          });
          this.asking.set(asked, waiting);
          if (waiting.length === 1) {
            this.post({ v: BRIDGE_VERSION, type: 'fileInfo', noteId, path: asked });
          }
        });
      },
      openFile: (src: string, name: string, action: FileAction) => {
        const asked = path(src);
        if (!asked) {
          this.notice(noteId, 'This file is not one Penmoss stores');
          return;
        }
        this.post({
          v: BRIDGE_VERSION,
          type: 'openFile',
          noteId,
          path: asked,
          name: name.slice(0, MAX_FILE_NAME),
          action,
        });
      },
    };
  }

  /** Resolves once the app answers for `path` (true: stored), or false after a while (A311). */
  protected waitForStore(path: string): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), STORE_PICTURE_MS);
      const waiting = this.storing.get(path) ?? [];
      waiting.push((ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
      this.storing.set(path, waiting);
    });
  }

  /**
   * A picture from a web address (T40 P8, ED13), fetched by the app on the
   * page's own origin: `https` only, and as the app's setting says: shown,
   * held for a tap, or not at all.
   */
  protected webPicture(
    noteId: string,
    src: string,
    now: boolean,
  ): { readonly url: string } | 'wait' | null {
    if (!/^https:\/\//i.test(src) || src.length > MAX_REMOTE_URL) return null;
    const mode = this.webPictures?.noteId === noteId ? this.webPictures.mode : 'off';
    if (mode === 'off') return null;
    if (mode === 'wait' && !now) return 'wait';
    return { url: `${REMOTE_PICTURE_PATH}?${now ? 'now=1&' : ''}u=${encodeURIComponent(src)}` };
  }

  protected showUnsupported(open: OpenNote, nodeTypes: readonly string[]): void {
    const { title, unsupported } = this.elements;
    title.readOnly = true;
    unsupported.textContent = open.replica.plainText();
    unsupported.hidden = false;
    this.post({ v: BRIDGE_VERSION, type: 'unsupported', noteId: open.noteId, nodeTypes });
  }
}
