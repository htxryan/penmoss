import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PluginRegistry } from '../src/registry';
import { SHIPPED, SHIPPED_FOLDERS, PAGES_ID, EXCALIDRAW_ID, MAPS_ID } from '../src/shipped';
import {
  forget,
  frameGrant,
  keepOnceOn,
  missingGrants,
  parseStates,
  pluginStatus,
  turnOff,
  turnOn,
} from '../src/state';

const timeline = {
  id: 'com.example.timeline',
  name: 'Timeline',
  version: '0.1.0',
  api: 1,
  description: 'Timelines.',
  author: 'Example',
  kinds: [
    {
      id: 'timeline',
      name: 'Timeline',
      icon: 'graph',
      storage: 'files',
      extension: 'timeline',
      viewer: 'view.html',
      new: { title: 'New Timeline…' },
    },
  ],
  commands: [
    { id: 'zoom', title: 'Zoom to Fit', when: 'kind:timeline' },
    { id: 'about', title: 'About Timelines' },
  ],
  permissions: ['bases'],
  network: ['api.example.com'],
};
const source = (json: unknown, folder = 'timeline') => ({ folder, manifest: JSON.stringify(json) });

describe('the shipped plugins', () => {
  it('are every folder of plugins/ with a manifest, each under its own id', () => {
    const plugins = fileURLToPath(new URL('../../../plugins', import.meta.url));
    const onDisk = readdirSync(plugins)
      .map((folder) => ({ folder, file: join(plugins, folder, 'penmoss-plugin.json') }))
      .filter(({ file }) => existsSync(file))
      .map(({ folder, file }) => [
        (JSON.parse(readFileSync(file, 'utf8')) as { id: string }).id,
        folder,
      ]);
    expect(SHIPPED_FOLDERS).toEqual(Object.fromEntries(onDisk));
    expect(new Set(SHIPPED.map((manifest) => manifest.id)).size).toBe(SHIPPED.length);
  });
});

describe('the plugin registry', () => {
  it('has every plugin off until turned on, shipped ones too', () => {
    const registry = new PluginRegistry(SHIPPED, [source(timeline)], {});
    expect(registry.plugins.map((plugin) => plugin.status)).toEqual(
      registry.plugins.map(() => 'off'),
    );
    expect(registry.creatable()).toEqual([]);
    const pagesOn = new PluginRegistry(SHIPPED, [], turnOn({}, registry.get(PAGES_ID)!.manifest));
    expect(pagesOn.get(PAGES_ID)?.status).toBe('on');
    expect(pagesOn.creatable().map((c) => c.key)).toEqual(['app.penmoss.pages/page']);
  });

  it('keeps Pages, Excalidraw and the app’s own features on where a device had them before plugins began off', () => {
    const kept = keepOnceOn({}, SHIPPED);
    const features = [
      'app.penmoss.mermaid',
      'app.penmoss.token-count',
      'app.penmoss.line-symbols',
      'app.penmoss.dad-jokes',
      'app.penmoss.hover-previews',
      'app.penmoss.workspaces',
      'app.penmoss.homepage',
      'app.penmoss.footnotes-tab',
      'app.penmoss.note-keys',
    ];
    expect(Object.keys(kept).sort()).toEqual([EXCALIDRAW_ID, PAGES_ID, ...features].sort());
    const registry = new PluginRegistry(SHIPPED, [], kept);
    expect(registry.on().map((plugin) => plugin.id)).toEqual([
      PAGES_ID,
      EXCALIDRAW_ID,
      ...features,
    ]);
    // One turned off stays off; the rest are left alone.
    const off = turnOff({}, PAGES_ID);
    expect(keepOnceOn(off, SHIPPED)[PAGES_ID]?.on).toBe(false);
    expect(keepOnceOn(kept, SHIPPED)).toBe(kept);
  });

  it('turns a plugin on with what it asks, and pauses it when it asks for more', () => {
    const plugin = new PluginRegistry(SHIPPED, [source(timeline)], {}).get('com.example.timeline')!;
    let states = turnOn({}, plugin.manifest);
    expect(new PluginRegistry(SHIPPED, [source(timeline)], states).get(plugin.id)?.status).toBe(
      'on',
    );
    const asksMore = { ...timeline, network: ['api.example.com', 'tiles.example.com'] };
    const paused = new PluginRegistry(SHIPPED, [source(asksMore)], states).get(plugin.id)!;
    expect(paused.status).toBe('paused');
    expect(missingGrants(paused.manifest, states[plugin.id]!)).toEqual({
      permissions: [],
      network: ['tiles.example.com'],
    });
    states = turnOff(states, plugin.id);
    expect(pluginStatus(plugin.manifest, false, states)).toBe('off');
    expect(forget(states, plugin.id)).toEqual({});
  });

  it('turns Pages off, and lists its pages with a fallback when it is', () => {
    const registry = new PluginRegistry(SHIPPED, [], turnOff({}, PAGES_ID));
    expect(registry.get(PAGES_ID)?.status).toBe('off');
    expect(registry.creatable()).toEqual([]);
    expect(registry.kind('app.penmoss.pages/page')).toMatchObject({
      name: 'Page',
      icon: 'page',
      pluginName: 'Pages',
      on: false,
      known: true,
    });
    expect(registry.kind('com.gone.thing/mind-map')).toMatchObject({
      name: 'Mind Map',
      icon: 'file',
      known: false,
      on: false,
    });
    expect(registry.kind('note')).toBeNull();
  });

  it('offers commands with when respected', () => {
    const states = turnOn(keepOnceOn({}, SHIPPED), {
      id: timeline.id,
      permissions: ['bases'],
      network: ['api.example.com'],
    });
    const registry = new PluginRegistry(SHIPPED, [source(timeline)], states);
    expect(registry.commands().map((c) => c.command.id)).toEqual(['about']);
    expect(registry.commands('com.example.timeline/timeline').map((c) => c.command.id)).toEqual([
      'zoom',
      'about',
    ]);
    expect(registry.commands('app.penmoss.pages/page').map((c) => c.command.id)).toEqual([
      'comment-element',
      'about',
    ]);
  });

  it('lists a folder that can’t load, with why', () => {
    const registry = new PluginRegistry(
      SHIPPED,
      [
        { folder: 'empty', manifest: null },
        { folder: 'bad-json', manifest: '{' },
        source({ ...timeline, id: PAGES_ID }, 'impostor'),
        source({ ...timeline, version: 'x' }, 'bad-version'),
      ],
      {},
    );
    expect(registry.plugins.map((p) => p.id)).toEqual(SHIPPED.map((m) => m.id));
    expect(registry.broken.map((b) => [b.folder, b.problems[0]!.field])).toEqual([
      ['bad-json', 'penmoss-plugin.json'],
      ['bad-version', 'version'],
      ['empty', 'penmoss-plugin.json'],
      ['impostor', 'id'],
    ]);
  });

  it('reads stored states and drops what is malformed', () => {
    expect(
      parseStates(
        '{"a":{"on":true,"permissions":["bases",3],"network":["x.com"]},"b":{"on":"yes"},"c":null}',
      ),
    ).toEqual({
      a: { on: true, permissions: ['bases'], network: ['x.com'] },
    });
    expect(parseStates('nope')).toEqual({});
    expect(parseStates(null)).toEqual({});
  });
});

describe('describeRegistry', () => {
  it('gives Android the plugins with the web’s words', async () => {
    const { describeRegistry } = await import('../src/describe');
    const summary = describeRegistry(
      new PluginRegistry(
        SHIPPED,
        [source(timeline), { folder: 'x', manifest: null }],
        keepOnceOn({}, SHIPPED),
      ),
    );
    expect(summary.plugins.map((p) => [p.id, p.status, p.adds, p.asks])).toEqual([
      [
        PAGES_ID,
        'on',
        'Page items, 1 command, 1 agent tool',
        ['Read and Add Comments', 'Show Content of Its Own'],
      ],
      // Drawings, kept on from before plugins began off, asking for nothing (PEN-296 T11).
      [EXCALIDRAW_ID, 'on', 'Excalidraw Diagram blocks', []],
      // Maps (PEN-376): a layout for bases, reading the view's rows and OpenFreeMap's tiles; off
      // until turned on, as every shipped plugin since.
      [MAPS_ID, 'off', 'Map layout for bases', ['Read Your Bases', 'Reach tiles.openfreemap.org']],
      // The features Obsidian gets from community plugins (PEN-367, PEN-371, PEN-364, PEN-361).
      ['app.penmoss.dates', 'off', 'Dates suggestions, 3 editor actions', []],
      ['app.penmoss.icons', 'off', 'Icons on notes, folders and tags', []],
      ['app.penmoss.tables', 'off', '3 editor actions', []],
      ['app.penmoss.outliner', 'off', '4 editor actions', []],
      // Templater (PEN-363): template fields.
      ['app.penmoss.templater', 'off', 'Template fields', []],
      // The app's own features a person may turn off (PEN-389), kept on as they were.
      ['app.penmoss.mermaid', 'on', 'Mermaid Diagrams', []],
      ['app.penmoss.token-count', 'on', 'Token Count in a note’s facts', []],
      ['app.penmoss.line-symbols', 'on', 'Line Symbols', []],
      ['app.penmoss.dad-jokes', 'on', 'Dad Jokes', []],
      ['app.penmoss.hover-previews', 'on', 'Hover Previews', []],
      ['app.penmoss.workspaces', 'on', 'Saved Workspaces', []],
      ['app.penmoss.homepage', 'on', 'Homepage', []],
      ['app.penmoss.footnotes-tab', 'on', 'Footnotes Tab', []],
      ['app.penmoss.note-keys', 'on', 'Note Keys', []],
      [
        'com.example.timeline',
        'off',
        'Timeline items, 2 commands',
        ['Read Your Bases', 'Reach api.example.com'],
      ],
    ]);
    expect(summary.plugins[0]!.kinds[0]).toEqual({
      kind: 'app.penmoss.pages/page',
      id: 'page',
      name: 'Page',
      icon: 'page',
      extension: 'page',
      newTitle: 'New Page…',
      // A page is only ever the page (PEN-334): no views to switch between.
      views: [],
      describable: true,
    });
    expect(summary.broken).toEqual([
      { folder: 'x', problems: ['penmoss-plugin.json: is missing'] },
    ]);
  });
});

describe('describeRegistry’s inserts (PEN-296 T5)', () => {
  it('gives each block type on its palette title and slash item, but Excalidraw’s', async () => {
    const { describeRegistry } = await import('../src/describe');
    const stamps = {
      id: 'com.example.stamps',
      name: 'Stamps',
      version: '1.0.0',
      api: 1,
      description: 'Stamps.',
      author: 'Tests',
      blocks: [
        {
          id: 'stamp',
          name: 'Stamp',
          source: 'stamp',
          picture: 'png',
          editor: 'editor.html',
          insert: { title: 'Stamp' },
        },
      ],
    };
    const summary = describeRegistry(
      new PluginRegistry(SHIPPED, [{ folder: 'stamps', manifest: JSON.stringify(stamps) }], {
        'com.example.stamps': { on: true, permissions: [], network: [] },
      }),
    );
    const inserts = Object.fromEntries(summary.plugins.map((p) => [p.id, p.inserts]));
    expect(inserts[EXCALIDRAW_ID]).toEqual([]);
    expect(inserts['com.example.stamps']).toEqual([
      { title: 'Insert: Stamp', item: 'plugin-com-example-stamps-stamp' },
    ]);
  });
});

describe('frameGrant (PEN-296 T3)', () => {
  const pages = SHIPPED.find((manifest) => manifest.id === PAGES_ID)!;
  const manifest = {
    id: timeline.id,
    permissions: ['bases' as const],
    network: ['api.example.com'],
  };

  it('gives a shipped plugin what it asks once on, until it is turned off', () => {
    expect(frameGrant(pages, true, {})).toBeNull();
    expect(frameGrant(pages, true, turnOn({}, pages))).toEqual({
      permissions: pages.permissions,
      network: pages.network,
    });
    expect(frameGrant(pages, true, turnOff({}, PAGES_ID))).toBeNull();
  });

  it('gives a notebook plugin only what it was given and still asks', () => {
    expect(frameGrant(manifest, false, {})).toBeNull();
    const on = turnOn({}, { ...manifest, network: ['api.example.com', 'old.example.com'] });
    expect(frameGrant(manifest, false, on)).toEqual({
      permissions: ['bases'],
      network: ['api.example.com'],
    });
    // Asking for more pauses it: no frame until it is allowed again.
    expect(frameGrant({ ...manifest, permissions: ['bases', 'notes'] }, false, on)).toBeNull();
  });
});
