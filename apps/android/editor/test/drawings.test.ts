/**
 * Plug-in blocks on Android (PEN-296 T10; drawings, PEN-189): the note editor's block services
 * through the app. The plug-in's frame is stood in for (it needs a real WebView;
 * `DrawingInstrumentedTest` runs Excalidraw's in the phone's): it answers the app's Done as
 * Excalidraw's editor does. What is tested is the page's side: Diagram: Excalidraw is offered
 * while its plug-in is on, the app is told when the editor opens and closes, its Done stores the
 * source and the picture as files and puts the block in the note, its Cancel puts nothing, Edit
 * asks the app for the source, and a block that couldn't be saved keeps the editor open.
 */
import { BLOCK_PLACEHOLDER_PATH } from '@penmoss/core/block-picture';
import { NOTE_ROOT } from '@penmoss/model/replica';
import { initNote } from '@penmoss/model/note';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import * as Y from '@y/y';
import { toBase64 } from 'lib0/buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorHost } from '../src/host';
import type { FromEditor, ToEditor } from '../src/protocol';

type StartBlock = (typeof import('@penmoss/plugins/frame'))['startBlockFrame'];
type BlockOptions = Parameters<StartBlock>[0];

const encode = (text: string) => new TextEncoder().encode(text);

/** The stand-in frame: what it was opened on, and what its Done gives back. */
const editors = vi.hoisted(() => ({
  opened: [] as Array<{ source: string | null; title: string; assets: string | null }>,
  closed: 0,
  rendered: [] as string[],
  picture: null as Uint8Array | null,
  take: (): Promise<{ scene: string; svg: string } | null> =>
    Promise.resolve({ scene: '{"type":"excalidraw","elements":[{}]}', svg: '<svg>1</svg>' }),
}));

vi.mock('@penmoss/plugins/frame', async (original) => {
  const actual = await original<typeof import('@penmoss/plugins/frame')>();
  const start = (options: BlockOptions) => {
    const source = options.open.source ? new TextDecoder().decode(options.open.source) : null;
    editors.opened.push({
      source,
      title: options.open.title,
      assets: 'assets' in options ? options.assets : null,
    });
    let busy = false;
    let done = false;
    // As Excalidraw's editor answers `block.finish`.
    const finish = () => {
      if (busy || done) return !done;
      busy = true;
      options.actions.saving(true);
      void (async () => {
        try {
          const drawn = await editors.take();
          if (!drawn) {
            done = true;
            options.actions.cancel();
            return;
          }
          await options.actions.done({
            source: encode(drawn.scene),
            picture: encode(drawn.svg),
            alt: null,
          });
          done = true;
        } catch (error) {
          options.actions.saving(false);
          options.ui.toast(
            `The drawing couldn't be saved: ${error instanceof Error ? error.message : String(error)}`,
            'error',
          );
        } finally {
          busy = false;
        }
      })();
      return true;
    };
    return Promise.resolve({
      url: 'https://penmoss-frame.invalid/frame?n=AbCdEfGhIjKlMnOpQrSt',
      finish,
      dispose: () => void editors.closed++,
    });
  };
  // A block an agent wrote, drawn by its plug-in in a hidden frame (PEN-296 T5).
  const render = (_doc: Document, options: Parameters<typeof actual.renderBlockInPage>[1]) => {
    editors.rendered.push(new TextDecoder().decode(options.source));
    return Promise.resolve(editors.picture);
  };
  return { ...actual, startBlockFrame: start, renderBlockInPage: render };
});

const NOTE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB2';
const hosts: EditorHost[] = [];

beforeEach(() => {
  editors.opened = [];
  editors.closed = 0;
  editors.rendered = [];
  editors.picture = new TextEncoder().encode('<svg>drawn</svg>');
  editors.take = () =>
    Promise.resolve({ scene: '{"type":"excalidraw","elements":[{}]}', svg: '<svg>1</svg>' });
});

afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  document.body.replaceChildren();
});

function opened() {
  const root = document.createElement('main');
  const title = document.createElement('textarea');
  const body = document.createElement('div');
  const unsupported = document.createElement('pre');
  root.append(title, body, unsupported);
  document.body.append(root);
  const sent: FromEditor[] = [];
  const bytes: Uint8Array[] = [];
  const host = new EditorHost({ root, title, body, unsupported }, (message) => sent.push(message), {
    postBytes: (each) => bytes.push(each),
  });
  hosts.push(host);
  const server = createYjs14Replica();
  initNote(server.doc, { id: NOTE, created: '2026-11-25T10:00:00-05:00', kind: 'note' }, 'Plan');
  server.doc.transact(() => {
    const paragraph = new Y.Node('paragraph');
    server.doc.get(NOTE_ROOT).push([paragraph]);
    paragraph.insert(0, 'Garden');
  });
  host.handle({
    v: 1,
    type: 'open',
    noteId: NOTE,
    synced: [{ id: '1', update: toBase64(server.encodeStateAsUpdate()) }],
    pending: [],
    editable: true,
  });
  // Excalidraw is on here, a shipped plug-in.
  host.receive(
    JSON.stringify({
      v: 1,
      type: 'blockPlugins',
      plugins: [{ pluginId: 'app.penmoss.excalidraw', files: null }],
    }),
  );
  const { editor } = host.editor!;
  /** Answers each `file` the page sends as the app does: stored. */
  const storeFiles = () => {
    for (const each of sent.splice(0)) {
      if (each.type === 'file')
        host.handle(message({ type: 'fileStored', path: each.path, ok: true }));
      else later.push(each);
    }
  };
  const later: FromEditor[] = [];
  return { host, sent, bytes, editor, storeFiles, later };
}

const message = (body: Record<string, unknown>): ToEditor =>
  ({ v: 1, noteId: NOTE, ...body }) as unknown as ToEditor;

/** Lets the page's promises run (a lazy import, hashing, the app's answers). */
const settle = async (times = 20) => {
  for (let i = 0; i < times; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** The note's drawings as markdown would name them: picture, then scene. */
function drawings(editor: ReturnType<typeof opened>['editor']): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  editor.state.doc.descendants((node) => {
    const link = node.marks.find((mark) => mark.type.name === 'link');
    if (node.type.name === 'image' && link) {
      found.push([node.attrs['src'] as string, link.attrs['href'] as string]);
    }
  });
  return found;
}

const offered = (host: EditorHost, sent: FromEditor[]) => {
  host.handle(message({ type: 'blocks', purpose: 'insert', query: 'excalidraw' }));
  const blocks = sent.filter((each) => each.type === 'blocks').at(-1) as Extract<
    FromEditor,
    { type: 'blocks' }
  >;
  return blocks.items.map((item) => item.label);
};

describe('plug-in blocks on Android (PEN-296 T10, PEN-189)', () => {
  it('offers Diagram: Excalidraw in the + sheet and the slash menu while its plug-in is on', () => {
    const { host, sent } = opened();
    expect(offered(host, sent)).toContain('Diagram: Excalidraw');
    host.receive(JSON.stringify({ v: 1, type: 'blockPlugins', plugins: [] }));
    expect(offered(host, sent)).not.toContain('Diagram: Excalidraw');
  });

  it('draws the open note’s pictures again as its plug-ins come and go', async () => {
    const { host, editor } = opened();
    editor.commands.insertContent({
      type: 'paragraph',
      content: [
        {
          type: 'image',
          attrs: { src: `attachments/${'6'.repeat(64)}.svg`, alt: 'Excalidraw Diagram' },
          marks: [{ type: 'link', attrs: { href: `attachments/${'5'.repeat(64)}.excalidraw` } }],
        },
      ],
    });
    await settle();
    expect(document.querySelectorAll('[data-testid="drawing"]')).toHaveLength(1);
    host.receive(JSON.stringify({ v: 1, type: 'blockPlugins', plugins: [] }));
    await settle();
    expect(document.querySelectorAll('[data-testid="drawing"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid="image"]')).toHaveLength(1);
    host.receive(
      JSON.stringify({
        v: 1,
        type: 'blockPlugins',
        plugins: [{ pluginId: 'app.penmoss.excalidraw', files: null }],
      }),
    );
    await settle();
    expect(document.querySelectorAll('[data-testid="drawing"]')).toHaveLength(1);
  });

  it('opens its editor from the APK’s own copy of the plug-in', async () => {
    const { host } = opened();
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    expect(editors.opened[0]!.assets).toMatch(/\/plugins\/excalidraw\/$/);
    const shown = document.querySelector('[data-testid="drawing-editor"]')!;
    expect(shown.getAttribute('aria-label')).toBe('New Excalidraw Diagram');
    const frame = shown.querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('src')).toMatch(/^https:\/\/penmoss-frame\.invalid\/frame\?n=/);
    host.handle({ v: 1, type: 'drawing', action: 'cancel' });
    await settle();
    expect(document.querySelector('[data-testid="drawing-editor"]')).toBeNull();
  });

  it('opens over the note, and Done stores both files and puts the drawing in', async () => {
    const { host, sent, bytes, editor, storeFiles, later } = opened();
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    expect(editors.opened.map(({ source, title }) => ({ source, title }))).toEqual([
      { source: null, title: 'New Excalidraw Diagram' },
    ]);
    expect(sent).toContainEqual({
      v: 1,
      type: 'drawing',
      title: 'New Excalidraw Diagram',
      saving: false,
    });

    host.handle({ v: 1, type: 'drawing', action: 'done' });
    for (let i = 0; i < 4; i++) {
      await settle();
      storeFiles();
    }
    const files = later.filter((each) => each.type === 'file');
    expect(files).toEqual([]);
    expect(bytes).toHaveLength(2);
    const [[svg, scene]] = drawings(editor) as [[string, string]];
    expect(svg).toMatch(/^attachments\/[0-9a-f]{64}\.svg$/);
    expect(scene).toMatch(/^attachments\/[0-9a-f]{64}\.excalidraw$/);
    expect(new TextDecoder().decode(bytes[0])).toBe('{"type":"excalidraw","elements":[{}]}');
    expect(new TextDecoder().decode(bytes[1])).toBe('<svg>1</svg>');
    expect(editors.closed).toBe(1);
    // The bar's buttons waited while Done was saved, and the drawing was kept.
    expect(later).toContainEqual({
      v: 1,
      type: 'drawing',
      title: 'New Excalidraw Diagram',
      saving: true,
    });
    expect(later).toContainEqual({ v: 1, type: 'drawing', title: null, kept: true });
  });

  it('keeps focus in its frame while open, so its keys reach the editor (aria-modal)', async () => {
    const { host } = opened();
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    const frame = document.querySelector<HTMLIFrameElement>(
      '[data-testid="drawing-editor-frame"]',
    )!;
    frame.focus();
    // The note's editor takes focus back after putting the block in: it goes back to the frame.
    const note = document.querySelector<HTMLElement>('.ProseMirror')!;
    note.focus();
    expect(document.activeElement).toBe(frame);
    host.handle({ v: 1, type: 'drawing', action: 'cancel' });
    await settle();
    // Closed, the note keeps focus.
    note.focus();
    expect(document.activeElement).toBe(note);
  });

  it('Cancel, or a new drawing left empty, puts nothing in the note', async () => {
    const { host, sent, bytes, editor } = opened();
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    host.handle({ v: 1, type: 'drawing', action: 'cancel' });
    await settle();
    expect(drawings(editor)).toEqual([]);
    expect(editors.closed).toBe(1);
    expect(sent).toContainEqual({ v: 1, type: 'drawing', title: null, kept: false });

    editors.take = () => Promise.resolve(null);
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    host.handle({ v: 1, type: 'drawing', action: 'done' });
    await settle();
    expect(drawings(editor)).toEqual([]);
    expect(bytes).toEqual([]);
    expect(editors.closed).toBe(2);
  });

  it('a drawing that could not be saved keeps the editor open, with a notice', async () => {
    const { host, sent, editor } = opened();
    editors.take = () => Promise.reject(new Error('the export failed'));
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    host.handle({ v: 1, type: 'drawing', action: 'done' });
    await settle();
    expect(editors.closed).toBe(0);
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: 'notice',
        message: "The drawing couldn't be saved: the export failed",
      }),
    );
    host.handle({ v: 1, type: 'drawing', action: 'cancel' });
    await settle();
    expect(editors.closed).toBe(1);
    expect(drawings(editor)).toEqual([]);
  });

  it('a file the phone could not store keeps the editor open too, and Done again saves it', async () => {
    const { host, sent, editor, storeFiles, later } = opened();
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    host.handle({ v: 1, type: 'drawing', action: 'done' });
    for (let i = 0; i < 4; i++) {
      await settle();
      for (const each of sent.splice(0)) {
        if (each.type === 'file')
          host.handle(message({ type: 'fileStored', path: each.path, ok: false }));
        else later.push(each);
      }
    }
    expect(editors.closed).toBe(0);
    const notices = later.flatMap((each) => (each.type === 'notice' ? [each.message] : []));
    expect(notices.some((each) => each.startsWith("The drawing couldn't be saved"))).toBe(true);
    // The drawing's last state, not the last message: a usage event may follow it.
    expect(later.filter((each) => each.type === 'drawing').at(-1)).toEqual({
      v: 1,
      type: 'drawing',
      title: 'New Excalidraw Diagram',
      saving: false,
    });
    host.handle({ v: 1, type: 'drawing', action: 'done' });
    for (let i = 0; i < 4; i++) {
      await settle();
      storeFiles();
    }
    expect(editors.closed).toBe(1);
    expect(drawings(editor)).toHaveLength(1);
  });

  it('Edit asks the app for the scene and opens it; a scene the phone lacks is said', async () => {
    const { host, sent, editor } = opened();
    const scene = `attachments/${'5'.repeat(64)}.excalidraw`;
    const svg = `attachments/${'6'.repeat(64)}.svg`;
    editor.commands.insertContent({
      type: 'paragraph',
      content: [
        {
          type: 'image',
          attrs: { src: svg, alt: 'Excalidraw Diagram' },
          marks: [{ type: 'link', attrs: { href: scene } }],
        },
      ],
    });
    await settle();
    const button = document.querySelector<HTMLButtonElement>('.pm-drawing-edit');
    expect(button).not.toBeNull();
    button!.click();
    await settle();
    expect(sent).toContainEqual({ v: 1, type: 'drawingScene', noteId: NOTE, path: scene });
    host.handle(
      message({
        type: 'drawingScene',
        path: scene,
        data: toBase64(encode('{"type":"excalidraw"}')),
      }),
    );
    await settle();
    expect(editors.opened.map(({ source, title }) => ({ source, title }))).toEqual([
      { source: '{"type":"excalidraw"}', title: 'Edit Excalidraw Diagram' },
    ]);
    host.handle({ v: 1, type: 'drawing', action: 'cancel' });
    await settle();
    expect(drawings(editor)).toEqual([[svg, scene]]);

    document.querySelector<HTMLButtonElement>('.pm-drawing-edit')!.click();
    await settle();
    host.handle(message({ type: 'drawingScene', path: scene, data: null }));
    await settle();
    expect(editors.opened).toHaveLength(1);
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: 'notice',
        message: "This drawing's file isn't on this phone yet",
      }),
    );
  });

  it('asks for a scene linked from a folder by its path in the notebook', async () => {
    const { sent, editor } = opened();
    const sha = '7'.repeat(64);
    editor.commands.insertContent({
      type: 'paragraph',
      content: [
        {
          type: 'image',
          attrs: { src: `../attachments/${'8'.repeat(64)}.svg`, alt: 'Excalidraw Diagram' },
          marks: [{ type: 'link', attrs: { href: `../attachments/${sha}.excalidraw` } }],
        },
      ],
    });
    await settle();
    document.querySelector<HTMLButtonElement>('.pm-drawing-edit')!.click();
    await settle();
    expect(sent).toContainEqual({
      v: 1,
      type: 'drawingScene',
      noteId: NOTE,
      path: `attachments/${sha}.excalidraw`,
    });
  });

  it('closing the note closes a drawing open over it, as Cancel', async () => {
    const { host, editor } = opened();
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    host.handle(message({ type: 'close' }));
    await settle();
    expect(editors.closed).toBe(1);
    expect(drawings(editor)).toEqual([]);
  });

  it('closing the note while Done is saved waits for the block to go in, then closes', async () => {
    const { host, editor, sent, storeFiles, later } = opened();
    const closed = () => [...later, ...sent].filter((each) => each.type === 'closed');
    host.handle(message({ type: 'insert', item: 'drawing' }));
    await settle();
    host.handle({ v: 1, type: 'drawing', action: 'done' });
    await settle();
    // The note is asked to close while the drawing's files are still being stored.
    host.handle(message({ type: 'close' }));
    await settle();
    expect(closed()).toEqual([]);
    for (let i = 0; i < 4; i++) {
      storeFiles();
      await settle();
    }
    expect(drawings(editor)).toHaveLength(1);
    expect(closed()).toEqual([{ v: 1, type: 'closed', noteId: NOTE }]);
  });

  it('draws a block an agent made when the note shows it, and keeps its picture', async () => {
    const { host, sent, bytes, editor, storeFiles } = opened();
    const scene = `attachments/${'5'.repeat(64)}.excalidraw`;
    editor.commands.insertContent({
      type: 'paragraph',
      content: [
        {
          type: 'image',
          attrs: { src: BLOCK_PLACEHOLDER_PATH, alt: 'Excalidraw Diagram' },
          marks: [{ type: 'link', attrs: { href: scene } }],
        },
      ],
    });
    await settle();
    expect(sent).toContainEqual({ v: 1, type: 'drawingScene', noteId: NOTE, path: scene });
    host.handle(
      message({
        type: 'drawingScene',
        path: scene,
        data: toBase64(encode('{"type":"excalidraw"}')),
      }),
    );
    for (let i = 0; i < 4; i++) {
      await settle();
      storeFiles();
    }
    expect(editors.rendered).toEqual(['{"type":"excalidraw"}']);
    expect(new TextDecoder().decode(bytes.at(-1))).toBe('<svg>drawn</svg>');
    const [[svg, linked]] = drawings(editor) as [[string, string]];
    expect(svg).toMatch(/^attachments\/[0-9a-f]{64}\.svg$/);
    expect(svg).not.toBe(BLOCK_PLACEHOLDER_PATH);
    expect(linked).toBe(scene);
  });

  it('keeps the placeholder when its plug-in couldn’t draw it', async () => {
    editors.picture = null;
    const { host, editor } = opened();
    const scene = `attachments/${'5'.repeat(64)}.excalidraw`;
    editor.commands.insertContent({
      type: 'paragraph',
      content: [
        {
          type: 'image',
          attrs: { src: BLOCK_PLACEHOLDER_PATH, alt: 'Excalidraw Diagram' },
          marks: [{ type: 'link', attrs: { href: scene } }],
        },
      ],
    });
    await settle();
    host.handle(message({ type: 'drawingScene', path: scene, data: toBase64(encode('{}')) }));
    await settle();
    expect(drawings(editor)).toEqual([[BLOCK_PLACEHOLDER_PATH, scene]]);
  });
});
