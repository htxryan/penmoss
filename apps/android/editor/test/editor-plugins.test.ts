/**
 * Plugin API 2 on Android (PEN-367, PEN-364): the page offers the editor actions of the plugins
 * on here that apply at the caret, in its state for the Block menu, and runs one the app names
 * (`pluginAction`) through the plugin's service frame, as one undo step, with the notebook's
 * time zone and this phone's settings. The service frame is stood in for (it needs a WebView).
 */
import { NOTE_ROOT } from '@penmoss/model/replica';
import { initNote } from '@penmoss/model/note';
import { createYjs14Replica } from '@penmoss/model/yjs14';
import * as Y from '@y/y';
import { toBase64 } from 'lib0/buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorHost } from '../src/host';
import type { FromEditor, ToEditor } from '../src/protocol';

type StartService = (typeof import('@penmoss/plugins/frame'))['startServiceFrame'];
type ServiceOptions = Parameters<StartService>[0];

/** What the stand-in service was asked, and how it answers. */
const service = vi.hoisted(() => ({
  asked: [] as Array<{ name: string; data: Record<string, unknown>; settings: unknown }>,
  answer: (name: string, data: Record<string, unknown>): unknown => {
    if (name !== 'action:sort-desc') throw new Error(`No handler for ${name}`);
    const table = data['table'] as { rows: Array<{ id: string; cells: string[] }> };
    return { table: { rows: [...table.rows].reverse() } };
  },
}));

vi.mock('@penmoss/plugins/frame', async (original) => {
  const actual = await original<typeof import('@penmoss/plugins/frame')>();
  const start = (options: ServiceOptions) =>
    Promise.resolve({
      url: 'https://penmoss-frame.invalid/frame?n=ServiceServiceServ',
      request: (name: string, data: unknown) => {
        const asked = data as Record<string, unknown>;
        service.asked.push({ name, data: asked, settings: options.settings() });
        try {
          return Promise.resolve(service.answer(name, asked));
        } catch (error) {
          return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
      dispose: () => undefined,
    });
  return { ...actual, startServiceFrame: start };
});

const NOTE = '01JD2Z7Q8R4T6Y8W0E2R4T6YB3';
const hosts: EditorHost[] = [];

beforeEach(() => {
  service.asked = [];
});

afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  document.body.replaceChildren();
});

const message = (body: Record<string, unknown>): ToEditor =>
  ({ v: 1, noteId: NOTE, ...body }) as unknown as ToEditor;

const settle = async (times = 30) => {
  for (let i = 0; i < times; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

function opened() {
  const root = document.createElement('main');
  const title = document.createElement('textarea');
  const body = document.createElement('div');
  const unsupported = document.createElement('pre');
  root.append(title, body, unsupported);
  document.body.append(root);
  const sent: FromEditor[] = [];
  const host = new EditorHost({ root, title, body, unsupported }, (each) => sent.push(each));
  hosts.push(host);
  const server = createYjs14Replica();
  initNote(server.doc, { id: NOTE, created: '2026-12-17T10:00:00-06:00', kind: 'note' }, 'Harvest');
  server.doc.transact(() => {
    const paragraph = new Y.Node('paragraph');
    server.doc.get(NOTE_ROOT).push([paragraph]);
    paragraph.insert(0, 'Crops');
  });
  host.handle({
    v: 1,
    type: 'open',
    noteId: NOTE,
    synced: [{ id: '1', update: toBase64(server.encodeStateAsUpdate()) }],
    pending: [],
    editable: true,
  });
  host.receive(
    JSON.stringify({
      v: 1,
      type: 'blockPlugins',
      plugins: [{ pluginId: 'app.penmoss.tables', files: null, settings: { unused: true } }],
      timeZone: 'Asia/Tokyo',
    }),
  );
  const { editor } = host.editor!;
  editor.commands.setTextSelection(editor.state.doc.content.size - 1);
  editor.commands.insertTable({ rows: 3, cols: 2, withHeaderRow: true });
  const texts = ['Item', 'Qty', 'Pears', '4', 'Apples', '12'];
  const cells: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') cells.push(pos);
  });
  // From the last cell back, so the earlier ones stay where they were.
  for (let i = cells.length - 1; i >= 0; i--) {
    const at = cells[i]! + 1;
    const inner = editor.state.doc.nodeAt(at);
    editor.commands.insertContentAt(inner?.isTextblock ? at + 1 : at, texts[i]!);
  }
  return { host, sent, editor };
}

/** The caret into the first cell holding `text`. */
function caretIn(editor: ReturnType<typeof opened>['editor'], text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text === text) at = pos + 1;
  });
  editor.commands.setTextSelection(at);
}

const lastState = (sent: FromEditor[]) =>
  sent.filter((each) => each.type === 'state').at(-1) as Extract<FromEditor, { type: 'state' }>;

const column = (editor: ReturnType<typeof opened>['editor']) => {
  const found: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'tableRow') found.push(node.firstChild?.textContent ?? '');
  });
  return found;
};

describe('plugin editor actions on Android (PEN-367, PEN-364)', () => {
  it('offers a table’s actions in the state while the caret is in a table, and none outside', async () => {
    const { sent, editor } = opened();
    caretIn(editor, 'Pears');
    await settle();
    expect(lastState(sent).actions.map((each) => each.title)).toEqual([
      'Sort Column Ascending',
      'Sort Column Descending',
      'Evaluate Formulas',
    ]);
    caretIn(editor, 'Crops');
    await settle();
    expect(lastState(sent).actions).toEqual([]);
  });

  it('runs the action the app names through the plugin, as one undo step', async () => {
    const { host, editor } = opened();
    caretIn(editor, 'Pears');
    host.handle(
      message({ type: 'pluginAction', plugin: 'app.penmoss.tables', action: 'sort-desc' }),
    );
    await settle();
    expect(column(editor)).toEqual(['Item', 'Apples', 'Pears']);
    const [asked] = service.asked;
    expect(asked!.name).toBe('action:sort-desc');
    expect(asked!.data['timeZone']).toBe('Asia/Tokyo');
    expect(asked!.data['today']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    host.handle(message({ type: 'format', command: 'undo' }));
    expect(column(editor)).toEqual(['Item', 'Pears', 'Apples']);
  });

  it('says what went wrong as a notice and changes nothing', async () => {
    const { host, sent, editor } = opened();
    caretIn(editor, 'Pears');
    host.handle(
      message({ type: 'pluginAction', plugin: 'app.penmoss.tables', action: 'formulas' }),
    );
    await settle();
    expect(column(editor)).toEqual(['Item', 'Pears', 'Apples']);
    const notice = sent.find((each) => each.type === 'notice') as Extract<
      FromEditor,
      { type: 'notice' }
    >;
    expect(notice.message).toBe(
      'Advanced Tables couldn’t Evaluate Formulas: No handler for action:formulas',
    );
  });
});
