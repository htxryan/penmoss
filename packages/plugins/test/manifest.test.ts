import { describe, expect, it } from 'vitest';
import pages from '@penmoss/plugin-pages/manifest';
import { API_VERSION, parseManifest, type Manifest } from '../src/manifest';

const minimal = {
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
    },
  ],
};

function problems(json: unknown): string[] {
  const result = parseManifest(json);
  return result.ok ? [] : result.problems.map((p) => `${p.field}: ${p.message}`);
}

describe('penmoss-plugin.json', () => {
  it('reads Pages’ own manifest', () => {
    const result = parseManifest(pages);
    expect(result.ok).toBe(true);
    const manifest = (result as { manifest: Manifest }).manifest;
    expect(manifest.kinds[0]).toMatchObject({ id: 'page', extension: 'page', icon: 'page' });
    expect(manifest.commands.map((c) => c.title)).toEqual(['Comment on an Element']);
  });

  it('reads a minimal manifest, with empty lists for what it leaves out', () => {
    const result = parseManifest(minimal);
    expect(result).toMatchObject({
      ok: true,
      manifest: { commands: [], panels: [], tools: [], blocks: [], permissions: [], network: [] },
    });
  });

  it('names the field of each problem', () => {
    expect(problems({ ...minimal, id: 'Com.Example' })).toEqual([
      'id: must be lower case, such as com.example.timeline',
    ]);
    expect(problems({ ...minimal, version: '1' })).toEqual([
      'version: must be a version such as 1.0.0',
    ]);
    expect(problems({ ...minimal, name: 'my timeline' })[0]).toMatch(
      /^name: must be in Title Case/,
    );
    expect(problems({ ...minimal, kinds: [{ ...minimal.kinds[0], extension: 'md' }] })).toEqual([
      'kinds[0].extension: must be 1 to 16 lower-case letters or digits, not md or base',
    ]);
    expect(
      problems({ ...minimal, kinds: [{ ...minimal.kinds[0], icon: 'icons/x.svg' }] })[0],
    ).toMatch(/^kinds\[0\]\.icon: must be one of the app's icons/);
    expect(
      problems({ ...minimal, kinds: [{ ...minimal.kinds[0], viewer: '../app.html' }] }),
    ).toEqual(['kinds[0].viewer: must be a relative path inside the plugin, such as viewer.html']);
    expect(problems({ ...minimal, permissions: ['everything'] })[0]).toMatch(
      /^permissions\[0\]: must be one of/,
    );
    expect(problems({ ...minimal, network: ['https://x.com/a'] })).toEqual([
      'network[0]: must be a host name such as api.example.com',
    ]);
    expect(
      problems({ ...minimal, commands: [{ id: 'go', title: 'Go', when: 'kind:other' }] }),
    ).toEqual(['commands[0].when: names no kind of this plugin (other)']);
    expect(
      problems({ ...minimal, tools: [{ name: 'Check', description: 'x', module: 't.js' }] }),
    ).toEqual(['tools[0].name: must be snake_case, such as check_page']);
    expect(problems([])).toEqual(['(manifest): must be an object']);
  });

  it('reads a kind’s views, and refuses one view, five, repeats or only wide ones', () => {
    const kind = minimal.kinds[0];
    const views = [
      { id: 'preview', title: 'Preview' },
      { id: 'both', title: 'Side by Side', wide: true },
      { id: 'source', title: 'Source' },
    ];
    const result = parseManifest({ ...minimal, kinds: [{ ...kind, views }] });
    expect(result.ok && result.manifest.kinds[0]!.views).toEqual(views);
    // Pages has none (PEN-334): a page is only ever the page.
    expect(
      parseManifest(pages).ok &&
        (parseManifest(pages) as { manifest: Manifest }).manifest.kinds[0]!.views,
    ).toBeUndefined();
    expect(problems({ ...minimal, kinds: [{ ...kind, views: views.slice(0, 1) }] })).toEqual([
      'kinds[0].views: must hold 2 to 4 views',
    ]);
    expect(
      problems({ ...minimal, kinds: [{ ...kind, views: [...views, ...views.slice(0, 2)] }] }),
    ).toContain('kinds[0].views: must hold 2 to 4 views');
    expect(
      problems({ ...minimal, kinds: [{ ...kind, views: [views[0], views[0]] }] }).join('\n'),
    ).toMatch(/views/);
    expect(
      problems({
        ...minimal,
        kinds: [{ ...kind, views: views.map((v) => ({ ...v, wide: true })) }],
      }),
    ).toEqual(['kinds[0].views: needs a view that isn’t wide, for a phone']);
  });

  it('refuses a manifest for a newer plugin API, saying to update', () => {
    expect(problems({ ...minimal, api: API_VERSION + 1 })[0]).toMatch(/update Penmoss/);
  });

  it('refuses repeated ids and extensions', () => {
    const kind = minimal.kinds[0];
    expect(problems({ ...minimal, kinds: [kind, { ...kind, extension: 'other' }] })).toEqual([
      'kinds[1].id: repeats “timeline”',
    ]);
    expect(problems({ ...minimal, kinds: [kind, { ...kind, id: 'other' }] })).toEqual([
      'kinds[1].extension: repeats “timeline”',
    ]);
  });

  it('checks blocks: source, picture, editor and insert entry', () => {
    const block = {
      id: 'chart',
      name: 'Chart',
      source: 'chart',
      picture: 'svg',
      editor: 'editor.html',
      insert: { title: 'Chart', keywords: ['graph'] },
    };
    expect(parseManifest({ ...minimal, kinds: [], blocks: [block] }).ok).toBe(true);
    expect(problems({ ...minimal, kinds: [], blocks: [{ ...block, picture: 'gif' }] })).toEqual([
      'blocks[0].picture: must be one of svg, png, webp',
    ]);
    expect(problems({ ...minimal, kinds: [], blocks: [{ ...block, source: 'svg' }] })).toEqual([
      'blocks[0].source: must not be a picture type',
    ]);
  });

  it('refuses a plugin that adds nothing', () => {
    expect(problems({ ...minimal, kinds: [] })).toEqual([
      '(manifest): adds nothing: give it kinds, commands, panels, tools, blocks, suggesters, actions, decorations, templates, code blocks, note fields or base layouts',
    ]);
  });

  // PEN-363: a plugin that fills templates, chooses folder templates, or both.
  describe('templates', () => {
    const templater = {
      ...minimal,
      api: 2,
      kinds: [],
      service: 'service.html',
      templates: { fill: true, folders: true },
    };

    it('reads what it does with templates', () => {
      const result = parseManifest(templater);
      expect(result.ok && result.manifest.templates).toEqual({ fill: true, folders: true });
      const fill = parseManifest({ ...templater, templates: { fill: true } });
      expect(fill.ok && fill.manifest.templates).toEqual({ fill: true, folders: false });
    });

    it('refuses nothing turned on, unknown keys, non-booleans and no service', () => {
      expect(problems({ ...templater, templates: {} })).toEqual([
        'templates: must turn on fill, folders or both',
      ]);
      expect(problems({ ...templater, templates: { fill: true, cursor: true } })).toEqual([
        'templates: has no cursor',
      ]);
      expect(problems({ ...templater, templates: { fill: 'yes' } })).toContain(
        'templates.fill: must be true or false',
      );
      const noService: Record<string, unknown> = { ...templater };
      delete noService['service'];
      expect(problems(noService)).toEqual([
        'service: is needed for suggesters, actions, templates, code blocks and note fields: the file that answers them',
      ]);
    });
  });

  // PEN-376: layouts for bases, with their options drawn by the app.
  describe('baseViews', () => {
    const layout = {
      type: 'timeline',
      name: 'Timeline',
      icon: 'calendar',
      entry: 'timeline.html',
      options: [
        { key: 'start', label: 'Start Date', type: 'property' },
        { key: 'zoom', label: 'Zoom', type: 'number', min: 1, max: 10, default: 3 },
        {
          key: 'scale',
          label: 'Scale',
          type: 'choice',
          choices: [
            { value: 'day', label: 'Days' },
            { value: 'week', label: 'Weeks' },
          ],
        },
        { key: 'today', label: 'Show Today', type: 'toggle', default: true },
        { key: 'title', label: 'Caption', type: 'text', placeholder: 'Such as 2026' },
      ],
    };
    const withLayout = (over: Record<string, unknown> = {}, permissions = ['bases']) => ({
      ...minimal,
      kinds: [],
      permissions,
      baseViews: [{ ...layout, ...over }],
    });

    it('reads Maps’ own manifest', async () => {
      const maps = (await import('@penmoss/plugin-maps/manifest')).default;
      const result = parseManifest(maps);
      expect(result.ok).toBe(true);
      const manifest = (result as { manifest: Manifest }).manifest;
      expect(manifest.baseViews[0]).toMatchObject({ type: 'map', name: 'Map', entry: 'map.html' });
      expect(manifest.baseViews[0]!.options.map((each) => each.key)).toEqual([
        'coordinates',
        'markerColor',
        'center',
        'defaultZoom',
        'mapHeight',
      ]);
      expect(manifest.network).toEqual(['tiles.openfreemap.org']);
    });

    it('reads a layout and each kind of option', () => {
      const result = parseManifest(withLayout());
      expect(result.ok).toBe(true);
      const manifest = (result as { manifest: Manifest }).manifest;
      expect(manifest.baseViews).toEqual([layout]);
      expect(manifest.kinds).toEqual([]);
    });

    it('needs the bases permission', () => {
      expect(problems(withLayout({}, []))).toEqual([
        'permissions: must include bases: a base layout is given the view’s rows',
      ]);
    });

    it('refuses Penmoss’s own layouts, a view’s own keys and bad options', () => {
      expect(problems(withLayout({ type: 'table' }))).toEqual([
        'baseViews[0].type: is one of Penmoss’s own layouts (table)',
      ]);
      expect(problems(withLayout({ type: 'Map View' }))).toEqual([
        'baseViews[0].type: must be lower case, such as map',
      ]);
      expect(
        problems(withLayout({ options: [{ key: 'order', label: 'Order', type: 'text' }] })),
      ).toEqual(['baseViews[0].options[0].key: is a view’s own key (order)']);
      expect(
        problems(
          withLayout({ options: [{ key: 'zoom', label: 'Zoom', type: 'number', min: 5, max: 1 }] }),
        ),
      ).toEqual(['baseViews[0].options[0].max: must be more than min']);
      expect(
        problems(withLayout({ options: [{ key: 'x', label: 'X', type: 'colour' }] }))[0],
      ).toMatch(/^baseViews\[0\]\.options\[0\]\.type: must be one of/);
      expect(
        problems({
          ...withLayout(),
          baseViews: [layout, { ...layout, name: 'Timeline Two' }],
        }),
      ).toEqual(['baseViews[1].type: repeats “timeline”']);
    });
  });

  // PEN-296 T5: what a tool works on, its arguments, and whether it writes.
  describe('tools', () => {
    const stampBlock = {
      id: 'stamp',
      name: 'Stamp',
      source: 'stamp',
      picture: 'svg',
      editor: 'editor.html',
      insert: { title: 'Stamp' },
      agentGuide: 'guide.md',
    };
    const tool = (over: Record<string, unknown>) => ({
      name: 'count_cards',
      description: 'Counts.',
      module: 'tools/count.js',
      ...over,
    });

    it('is for the first kind by default, with no arguments, reading only', () => {
      const result = parseManifest({ ...minimal, tools: [tool({})] });
      expect(result).toMatchObject({
        ok: true,
        manifest: {
          tools: [
            { for: 'kind:timeline', input: { type: 'object', properties: {} }, writes: false },
          ],
        },
      });
    });

    it('is for a block, with arguments, and may write', () => {
      const result = parseManifest({
        ...minimal,
        kinds: [],
        blocks: [stampBlock],
        tools: [
          tool({
            name: 'recolour_stamp',
            writes: true,
            input: {
              type: 'object',
              properties: {
                colour: { type: 'string', enum: ['red', 'blue'], description: 'The colour' },
                size: { type: 'number', minimum: 0 },
                tags: { type: 'array', items: { type: 'string' }, maxItems: 5 },
              },
              required: ['colour'],
            },
          }),
        ],
      });
      expect(result).toMatchObject({
        ok: true,
        manifest: {
          blocks: [{ agentGuide: 'guide.md' }],
          tools: [{ for: 'block:stamp', writes: true, input: { required: ['colour'] } }],
        },
      });
    });

    it('refuses what it can’t be for, and arguments Penmoss can’t check', () => {
      expect(problems({ ...minimal, tools: [tool({ for: 'block:nope' })] })).toEqual([
        'tools[0].for: names no block “nope” of this plugin',
      ]);
      expect(problems({ ...minimal, tools: [tool({ for: 'page' })] })).toEqual([
        'tools[0].for: must be kind:<kind id> or block:<block id>',
      ]);
      expect(
        problems({
          ...minimal,
          tools: [
            tool({
              writes: 'yes',
              input: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  when: { type: 'string', format: 'date' },
                  deep: {
                    type: 'array',
                    items: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
                  },
                },
                required: ['missing'],
              },
            }),
          ],
        }),
      ).toEqual([
        'tools[0].input.properties.id: is given by Penmoss itself: name it otherwise',
        'tools[0].input.properties.when: has format, which Penmoss doesn’t check: use type, description, enum, maxLength, minimum, maximum, items or maxItems',
        'tools[0].input.properties.deep: lists nest at most two deep',
        'tools[0].input.required: must list arguments it declares',
        'tools[0].writes: must be true or false',
      ]);
      expect(problems({ ...minimal, kinds: [], commands: [], tools: [tool({})] })).toContain(
        'tools[0].for: a tool works on an item of a kind, or a block: add one to the plugin',
      );
    });
  });
});
