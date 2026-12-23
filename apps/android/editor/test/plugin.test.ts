/**
 * The plugin page (PEN-296 T4, P6): its own messages against apps/android/contract/plugin-v1.json
 * (the Kotlin PluginProtocolTest reads the same file), and its host as the app drives it: the
 * item opened from stored updates, the plugin's viewer registered with the app before its frame
 * loads, the shared item API's edits handed back as updates, whole-item comments, and a frame
 * that says hello with a token the page never made left unstarted.
 */
import { writeItemText, readItemText, setItemExt } from '@penmoss/model/item';
import * as Y from '@y/y';
import { toBase64 } from 'lib0/buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import contractJson from '../../contract/plugin-v1.json';
import { PluginHost } from '../src/plugin-host';
import {
  encodePlugin,
  parseFromPlugin,
  parseToPlugin,
  RUNNER_ORIGIN,
  type FromPlugin,
} from '../src/plugin-protocol';
import type { FromEditor } from '../src/protocol';

const contract = contractJson as unknown as {
  toPlugin: unknown[];
  fromPlugin: unknown[];
  invalidToPlugin: string[];
  invalidFromPlugin: string[];
};

describe('the plugin page’s messages', () => {
  it('reads every example the app sends, and writes them back the same', () => {
    for (const example of contract.toPlugin) {
      const message = parseToPlugin(JSON.stringify(example));
      expect(message, JSON.stringify(example)).not.toBeNull();
      expect(JSON.parse(encodePlugin(message!))).toEqual(example);
    }
  });

  it('reads every example the page sends', () => {
    for (const example of contract.fromPlugin) {
      const message = parseFromPlugin(JSON.stringify(example));
      expect(message, JSON.stringify(example)).not.toBeNull();
      expect(JSON.parse(encodePlugin(message!))).toEqual(example);
    }
  });

  it('refuses malformed messages and other versions', () => {
    for (const raw of contract.invalidToPlugin) expect(parseToPlugin(raw), raw).toBeNull();
    for (const raw of contract.invalidFromPlugin) expect(parseFromPlugin(raw), raw).toBeNull();
  });
});

const NOTE = '01JC0000000000000000000001';
const MANIFEST = {
  id: 'com.example.cards',
  name: 'Cards',
  version: '1.0.0',
  api: 1,
  description: 'Index cards.',
  author: 'Penmoss Tests',
  kinds: [
    {
      id: 'card',
      name: 'Card',
      icon: 'file',
      storage: 'files',
      extension: 'card',
      viewer: 'viewer.html',
      new: { title: 'New Card…' },
    },
  ],
  panels: [{ id: 'outline', title: 'Card Outline', view: 'panel.html', when: 'kind:card' }],
  permissions: ['comments'],
};

const encoder = new TextEncoder();
const file = (path: string, text: string): [string, string] => [
  path,
  toBase64(encoder.encode(text)),
];

/** A card item as another device made it: its kind and one file. */
const STORED = (() => {
  const doc = new Y.Doc();
  setItemExt(doc, 'card');
  writeItemText(doc, 'card.md', 'First draft');
  return toBase64(Y.encodeStateAsUpdate(doc));
})();
const storedCard = () => STORED;

function setup() {
  document.body.innerHTML =
    '<main id="viewer"></main><section id="panel" hidden></section><p id="problem" hidden></p>';
  const sent: (FromEditor | FromPlugin)[] = [];
  const host = new PluginHost(
    {
      viewer: document.getElementById('viewer')!,
      panel: document.getElementById('panel')!,
      problem: document.getElementById('problem')!,
    },
    (message) => sent.push(message),
    window,
  );
  const send = (message: unknown) => host.receive(JSON.stringify(message));
  return { host, sent, send };
}

/** Says hello to the page's frame host as a frame with `token` would, and takes its port. */
function hello(token: string): { port: MessagePort | null } {
  const got: { port: MessagePort | null } = { port: null };
  const source = {
    postMessage: (_data: unknown, _origin: string, ports: MessagePort[]) => {
      got.port = ports[0] ?? null;
    },
  };
  const event = new MessageEvent('message', { data: { penmoss: 'hello', api: 1, token } });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
  return got;
}

function call(port: MessagePort, id: number, method: string, params?: unknown) {
  return new Promise<{ id: number; result?: unknown; error?: { code: string } }>((resolve) => {
    port.onmessage = (
      event: MessageEvent<{ id: number; result?: unknown; error?: { code: string } }>,
    ) => {
      if (event.data.id === id) resolve(event.data);
    };
    port.postMessage({ id, method, params });
  });
}

const tokenOf = (html: string) =>
  (
    JSON.parse(
      /content="([^"]+)"/
        .exec(html)![1]!
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&'),
    ) as { token: string }
  ).token;

afterEach(() => vi.useRealTimers());

describe('the plugin page', () => {
  it('opens the item, shows its viewer once the app serves the frame, and syncs edits back', async () => {
    const { sent, send } = setup();
    send({
      v: 1,
      type: 'open',
      noteId: NOTE,
      synced: [{ id: 'u1', update: storedCard() }],
      pending: [],
      editable: true,
    });
    expect(sent.find((m) => m.type === 'opened')).toMatchObject({ noteId: NOTE });
    send({
      v: 1,
      type: 'plugin',
      noteId: NOTE,
      kind: 'com.example.cards/card',
      pluginId: 'com.example.cards',
      files: [
        file('penmoss-plugin.json', JSON.stringify(MANIFEST)),
        file('viewer.html', '<h1>Card</h1>'),
        file('panel.html', '<p>Outline</p>'),
      ],
    });
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'frame')).toBe(true));
    const frame = sent.find((m) => m.type === 'frame') as Extract<FromPlugin, { type: 'frame' }>;
    // Its CSP is the runner's, for what the manifest asks: no network, no page frames.
    expect(frame.csp).toContain('connect-src blob: data:;');
    expect(frame.csp).toContain("frame-src 'none'");
    expect(frame.csp).toContain('sandbox allow-scripts');
    expect(frame.network).toEqual([]);
    // Nothing loads until the app says it serves the frame.
    expect(document.querySelector('iframe')).toBeNull();
    send({ v: 1, type: 'frameReady', id: frame.id });
    await vi.waitFor(() => expect(document.querySelector('iframe')).not.toBeNull());
    const iframe = document.querySelector('iframe')!;
    expect(iframe.getAttribute('src')).toBe(`${RUNNER_ORIGIN}/frame?n=${frame.id}`);
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(sent.find((m) => m.type === 'shown')).toMatchObject({
      state: 'shown',
      panels: [{ id: 'outline', title: 'Card Outline' }],
    });

    // A frame with a token the page never made isn't started.
    expect(hello('made-up').port).toBeNull();
    const viewer = hello(tokenOf(frame.html));
    expect(viewer.port).not.toBeNull();
    const port = viewer.port!;
    expect(await call(port, 1, 'item.files.read', { path: 'card.md' })).toMatchObject({
      result: 'First draft',
    });
    expect(await call(port, 2, 'item.files.write', { path: 'card.md', text: 'Second' })).toEqual({
      id: 2,
      result: null,
    });
    // The edit reaches the app as an update it stores and syncs.
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'update')).toBe(true), {
      timeout: 3000,
    });
    const update = sent.find((m) => m.type === 'update') as Extract<FromEditor, { type: 'update' }>;
    const copy = new Y.Doc();
    Y.applyUpdate(
      copy,
      Uint8Array.from(atob(storedCard()), (c) => c.charCodeAt(0)),
    );
    Y.applyUpdate(
      copy,
      Uint8Array.from(atob(update.update), (c) => c.charCodeAt(0)),
    );
    expect(readItemText(copy, 'card.md')).toBe('Second');

    // ui calls go to the app; comments.compose opens its Comments sheet.
    await call(port, 3, 'ui.toast', { text: 'Saved' });
    await call(port, 4, 'comments.compose');
    expect(sent.filter((m) => m.type === 'ui')).toEqual([
      { v: 1, type: 'ui', noteId: NOTE, action: 'toast', text: 'Saved', tone: 'done' },
      { v: 1, type: 'ui', noteId: NOTE, action: 'compose' },
    ]);
    // Data it wasn't given is refused, as on every platform.
    expect((await call(port, 5, 'frames.page')).error?.code).toBe('not_allowed');

    // On a file's lines (PEN-297 T8): the sheet's composer says where, and opens as it is.
    await call(port, 6, 'comments.compose', { file: 'card.md', from: 0, to: 3 });
    expect(sent.filter((m) => m.type === 'commentDraft').at(-1)).toMatchObject({
      kind: 'range',
      quote: 'Second',
      place: 'card.md, line 1',
    });
    expect(sent.filter((m) => m.type === 'ui').at(-1)).toEqual({
      v: 1,
      type: 'ui',
      noteId: NOTE,
      action: 'compose',
      placed: true,
    });
    send({ v: 1, type: 'commentCreate', noteId: NOTE, body: 'Longer?', target: null });
    await vi.waitFor(() =>
      expect(sent.filter((m) => m.type === 'comments').at(-1)).toMatchObject({
        threads: [{ kind: 'range', quote: 'Second', place: 'card.md, line 1' }],
      }),
    );
    // Picked in the sheet to be shown: the viewer hears where it is.
    const listed = sent.filter((m) => m.type === 'comments').at(-1) as unknown as {
      threads: readonly { id: string }[];
    };
    const shown = new Promise<unknown>((resolve) => {
      port.onmessage = (event: MessageEvent<{ event?: string; data?: unknown }>) => {
        if (event.data.event === 'comments.show') resolve(event.data.data);
      };
    });
    send({
      v: 1,
      type: 'commentActive',
      noteId: NOTE,
      threadId: listed.threads[0]!.id,
      reveal: true,
    });
    expect(await shown).toMatchObject({
      place: { file: 'card.md', label: 'card.md, line 1', lines: { from: 1, to: 1 } },
    });
  });

  it('says the item’s details for the Metadata sheet, and makes the changes it asks for', async () => {
    const { sent, send } = setup();
    const open = (editable: boolean) =>
      send({
        v: 1,
        type: 'open',
        noteId: NOTE,
        synced: [{ id: 'u1', update: storedCard() }],
        pending: [],
        editable,
      });
    const info = () => sent.filter((m) => m.type === 'noteInfo').at(-1);
    open(true);
    expect(info()).toMatchObject({
      noteId: NOTE,
      description: null,
      ai: 'inherit',
      properties: [],
    });
    expect(sent.find((m) => m.type === 'tags')).toMatchObject({ noteId: NOTE, tags: [] });

    send({ v: 1, type: 'setTag', noteId: NOTE, tag: 'launch', on: true });
    send({ v: 1, type: 'setDescription', noteId: NOTE, text: 'The launch, on one card.' });
    send({
      v: 1,
      type: 'setProperty',
      noteId: NOTE,
      name: 'owner',
      propertyType: 'text',
      input: 'Sam',
      items: [],
    });
    await vi.waitFor(() =>
      expect(info()).toMatchObject({
        description: 'The launch, on one card.',
        descriptionBy: 'hand',
        properties: [{ name: 'owner', propertyType: 'text', text: 'Sam' }],
      }),
    );
    expect(sent.filter((m) => m.type === 'tags').at(-1)).toMatchObject({ tags: ['launch'] });
    // They sync as any edit does, and what can't be done is said.
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'update')).toBe(true), {
      timeout: 3000,
    });
    send({ v: 1, type: 'setTag', noteId: NOTE, tag: 'two words', on: true });
    expect(sent.at(-1)).toMatchObject({ type: 'notice', noteId: NOTE });

    // Read-only, nothing changes.
    open(false);
    send({ v: 1, type: 'setTag', noteId: NOTE, tag: 'launch', on: true });
    expect(sent.at(-1)).toMatchObject({ type: 'notice', message: 'It cannot be changed here' });
  });

  it('lists and writes whole-item comments for the Comments sheet', () => {
    const { sent, send } = setup();
    send({
      v: 1,
      type: 'open',
      noteId: NOTE,
      synced: [{ id: 'u1', update: storedCard() }],
      pending: [],
      editable: true,
    });
    send({ v: 1, type: 'commentDraft', noteId: NOTE, from: 'caret' });
    expect(sent.find((m) => m.type === 'commentDraft')).toMatchObject({ kind: 'note', quote: '' });
    send({ v: 1, type: 'commentCreate', noteId: NOTE, body: 'Shorter, please', target: null });
    return vi.waitFor(() =>
      expect(sent.filter((m) => m.type === 'comments').at(-1)).toMatchObject({
        open: 1,
        threads: [{ kind: 'note', comments: [{ body: 'Shorter, please' }] }],
      }),
    );
  });

  it('shows a kind’s panel under the viewer when the app asks', async () => {
    const { sent, send } = setup();
    send({
      v: 1,
      type: 'open',
      noteId: NOTE,
      synced: [{ id: 'u1', update: storedCard() }],
      pending: [],
      editable: true,
    });
    send({
      v: 1,
      type: 'plugin',
      noteId: NOTE,
      kind: 'com.example.cards/card',
      pluginId: 'com.example.cards',
      files: [
        file('penmoss-plugin.json', JSON.stringify(MANIFEST)),
        file('viewer.html', '<h1>Card</h1>'),
        file('panel.html', '<p>Outline</p>'),
      ],
    });
    const ready = async (count: number) => {
      await vi.waitFor(() =>
        expect(sent.filter((m) => m.type === 'frame').length).toBeGreaterThanOrEqual(count),
      );
      const frame = sent.filter((m) => m.type === 'frame')[count - 1] as { id: string };
      send({ v: 1, type: 'frameReady', id: frame.id });
    };
    await ready(1);
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'shown')).toBe(true));
    send({ v: 1, type: 'panel', noteId: NOTE, panel: 'outline' });
    await ready(2);
    const panel = document.getElementById('panel')!;
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(panel.querySelector('iframe')?.title).toBe('Card Outline');
    send({ v: 1, type: 'panel', noteId: NOTE, panel: null });
    await vi.waitFor(() => expect(panel.hidden).toBe(true));
  });

  it('says so when its plugin can’t show the item’s kind', async () => {
    const { sent, send } = setup();
    send({
      v: 1,
      type: 'open',
      noteId: NOTE,
      synced: [{ id: 'u1', update: storedCard() }],
      pending: [],
      editable: true,
    });
    send({
      v: 1,
      type: 'plugin',
      noteId: NOTE,
      kind: 'com.example.cards/deck',
      pluginId: 'com.example.cards',
      files: [file('penmoss-plugin.json', JSON.stringify(MANIFEST))],
    });
    await vi.waitFor(() =>
      expect(sent.find((m) => m.type === 'shown')).toMatchObject({ state: 'failed' }),
    );
    expect(document.getElementById('problem')!.hidden).toBe(false);
  });
});

describe('a page’s access on the phone (PEN-297 T7)', () => {
  const PAGES = {
    ...MANIFEST,
    id: 'com.example.pages',
    name: 'Little Pages',
    kinds: [{ ...MANIFEST.kinds[0]!, id: 'page', name: 'Page', extension: 'page' }],
    panels: [],
    permissions: ['contentFrames'],
  };
  const page = (() => {
    const doc = new Y.Doc();
    setItemExt(doc, 'page');
    writeItemText(doc, 'index.html', '<h1>Austin</h1>');
    writeItemText(
      doc,
      'page.json',
      JSON.stringify({ permissions: ['bases'], network: ['api.open-meteo.com'] }),
    );
    return toBase64(Y.encodeStateAsUpdate(doc));
  })();

  /** The viewer shown and its port, the page's grant sent first as the app does. */
  async function viewer(grant: string | null) {
    const harness = setup();
    const { sent, send } = harness;
    send({
      v: 1,
      type: 'open',
      noteId: NOTE,
      synced: [{ id: 'u1', update: page }],
      pending: [],
      editable: true,
    });
    send({ v: 1, type: 'pageGrant', noteId: NOTE, grant });
    send({
      v: 1,
      type: 'plugin',
      noteId: NOTE,
      kind: 'com.example.pages/page',
      pluginId: 'com.example.pages',
      files: [
        file('penmoss-plugin.json', JSON.stringify(PAGES)),
        file('viewer.html', '<p>Viewer</p>'),
      ],
    });
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'frame')).toBe(true));
    const frame = sent.find((m) => m.type === 'frame') as Extract<FromPlugin, { type: 'frame' }>;
    send({ v: 1, type: 'frameReady', id: frame.id });
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'shown')).toBe(true));
    const port = hello(tokenOf(frame.html)).port!;
    return { ...harness, port };
  }

  const frames = (sent: (FromEditor | FromPlugin)[]) =>
    sent.filter((m): m is Extract<FromPlugin, { type: 'frame' }> => m.type === 'frame');

  it('asks the app first, keeps the answer, and lets the page reach only what it allowed', async () => {
    const { sent, send, port } = await viewer(null);
    const opening = call(port, 1, 'frames.page');
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'askAccess')).toBe(true));
    expect(sent.find((m) => m.type === 'askAccess')).toEqual({
      v: 1,
      type: 'askAccess',
      noteId: NOTE,
      title: '',
      items: [
        { id: 'bases', label: 'Read Your Bases', host: false, on: false },
        { id: 'host:api.open-meteo.com', label: 'Reach api.open-meteo.com', host: true, on: false },
      ],
    });
    send({ v: 1, type: 'accessAnswer', noteId: NOTE, allow: true });
    const saved = sent.find((m) => m.type === 'savePageGrant') as Extract<
      FromPlugin,
      { type: 'savePageGrant' }
    >;
    expect(JSON.parse(saved.grant)).toEqual({
      permissions: ['bases'],
      network: ['api.open-meteo.com'],
      refused: { permissions: [], network: [] },
    });
    // The page's frame: its CSP lets the allowed site through, and the app is told so.
    await vi.waitFor(() => expect(frames(sent)).toHaveLength(2));
    const pageFrame = frames(sent)[1]!;
    expect(pageFrame.network).toEqual(['api.open-meteo.com']);
    expect(pageFrame.csp).toContain('https://api.open-meteo.com');
    send({ v: 1, type: 'frameReady', id: pageFrame.id });
    expect((await opening).result).toMatchObject({
      url: expect.stringContaining(pageFrame.id) as string,
    });

    // Its data calls go to the app, which asks the engine page.
    const pagePort = hello(tokenOf(pageFrame.html)).port!;
    const query = call(pagePort, 1, 'bases.query', { base: '01JC0000000000000000000002' });
    await vi.waitFor(() => expect(sent.some((m) => m.type === 'data')).toBe(true));
    const asked = sent.find((m) => m.type === 'data') as Extract<FromPlugin, { type: 'data' }>;
    expect(asked).toMatchObject({ method: 'bases.query' });
    expect(JSON.parse(asked.params)).toEqual({ base: '01JC0000000000000000000002' });
    send({
      v: 1,
      type: 'dataReply',
      id: asked.id,
      result: JSON.stringify({
        id: '01JC0000000000000000000002',
        name: 'Books',
        view: { id: 'v1', name: 'All Books', type: 'table' },
        columns: [{ id: 'file.name', name: 'Name' }],
        rows: [{ id: 'r1', title: 'Dune', values: { 'file.name': 'Dune' } }],
        total: 1,
      }),
      error: null,
    });
    expect((await query).result).toEqual({
      id: '01JC0000000000000000000002',
      name: 'Books',
      view: { id: 'v1', name: 'All Books', type: 'table' },
      columns: [{ id: 'file.name', name: 'Name' }],
      rows: [{ id: 'r1', title: 'Dune', values: { 'file.name': 'Dune' } }],
      total: 1,
    });
    // It asked for no tags: refused, naming what to add.
    expect((await call(pagePort, 2, 'tags.list')).error?.code).toBe('not_allowed');

    // Page Permissions… lists both on; turning the base off refuses it, and the viewer reloads.
    send({ v: 1, type: 'pagePermissions', noteId: NOTE });
    expect(sent.filter((m) => m.type === 'pagePermissions').at(-1)).toMatchObject({
      items: [
        { id: 'bases', on: true },
        { id: 'host:api.open-meteo.com', on: true },
      ],
    });
    send({ v: 1, type: 'setPagePermissions', noteId: NOTE, on: ['host:api.open-meteo.com'] });
    expect(
      JSON.parse(
        (sent.filter((m) => m.type === 'savePageGrant').at(-1) as { grant: string }).grant,
      ),
    ).toEqual({
      permissions: [],
      network: ['api.open-meteo.com'],
      refused: { permissions: ['bases'], network: [] },
    });
    expect((await call(pagePort, 3, 'bases.query', { base: 'x' })).error?.code).toBe('not_allowed');
  });

  it('opens sealed and asks nothing once it was refused', async () => {
    const refused = JSON.stringify({
      permissions: [],
      network: [],
      refused: { permissions: ['bases'], network: ['api.open-meteo.com'] },
    });
    const { sent, send, port } = await viewer(refused);
    const opening = call(port, 1, 'frames.page');
    await vi.waitFor(() => expect(frames(sent)).toHaveLength(2));
    expect(sent.some((m) => m.type === 'askAccess')).toBe(false);
    const pageFrame = frames(sent)[1]!;
    expect(pageFrame.network).toEqual([]);
    expect(pageFrame.csp).toContain('connect-src blob: data:;');
    send({ v: 1, type: 'frameReady', id: pageFrame.id });
    await opening;
    const pagePort = hello(tokenOf(pageFrame.html)).port!;
    expect((await call(pagePort, 1, 'bases.query', { base: 'x' })).error?.code).toBe('not_allowed');
  });
});
