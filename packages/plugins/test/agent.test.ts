import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHECK_PAGE, PAGE_GUIDE } from '@penmoss/plugin-pages/agent';
import {
  agentBlocks,
  agentKinds,
  mergeAgentKinds,
  runCodeTool,
  SHIPPED_AGENT_FILES,
} from '../src/agent';
import { parseManifest, type Manifest } from '../src/manifest';
import { PAGES_ID, SHIPPED } from '../src/shipped';

// PEN-296 T5: plug-ins' code tools in QuickJS, and the kinds agents get tools for.

const run = (
  source: string,
  input: unknown = {},
  more: Record<string, string> = {},
  timeMs = 2_000,
) =>
  runCodeTool({
    path: 'tools/tool.js',
    files: new Map([['tools/tool.js', source], ...Object.entries(more)]),
    input,
    limits: { timeMs, memoryBytes: 16 * 1024 * 1024 },
  });

describe('a code tool in QuickJS (P7)', () => {
  it('calls the module’s default export with its input, and gives text or JSON', async () => {
    expect(
      await run('export default ({ args }) => "Hello " + args.name', { args: { name: 'Ryan' } }),
    ).toMatchObject({
      text: 'Hello Ryan',
    });
    expect(await run('export default async () => ({ ok: true, n: 2 })')).toMatchObject({
      text: '{"ok":true,"n":2}',
    });
  });

  it('imports the plug-in’s own modules, relative to it', async () => {
    expect(
      await run(
        'import { twice } from "./lib/math.js"; export default () => String(twice(21))',
        {},
        {
          'tools/lib/math.js': 'export const twice = (n) => n * 2;',
        },
      ),
    ).toMatchObject({ text: '42' });
    const missing = await run('import { x } from "./nope.js"; export default () => x');
    expect('error' in missing && missing.error).toMatch(/no module tools\/nope\.js/);
  });

  it('sees nothing of the host: no network, timers, file system or process', async () => {
    expect(
      await run(
        'export default () => [typeof fetch, typeof setTimeout, typeof require, typeof process, typeof XMLHttpRequest].join(",")',
      ),
    ).toMatchObject({ text: 'undefined,undefined,undefined,undefined,undefined' });
  });

  it('stops after its time, and says so', async () => {
    const started = Date.now();
    const answer = await run('export default () => { for (;;) {} }', {}, {}, 300);
    expect(answer).toEqual({ error: 'it ran out of time (0.3 s)' });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('stops at its memory, and says so', async () => {
    const answer = await run(
      'export default () => { const all = []; for (;;) all.push(new ArrayBuffer(4 * 1024 * 1024)); }',
    );
    expect(answer).toEqual({ error: 'it ran out of memory (16 MB)' });
  });

  it('says when it throws, or exports nothing to call', async () => {
    expect(await run('export default () => { throw new Error("bad page") }')).toEqual({
      error: 'it failed: bad page',
    });
    expect(await run('export const x = 1;')).toEqual({
      error: 'tools/tool.js has no default export to call',
    });
  });
});

describe('check_page', () => {
  const check = (files: Record<string, string>, attachments: string[] = []) =>
    runCodeTool({
      path: 'tools/check.js',
      files: new Map([['tools/check.js', CHECK_PAGE]]),
      input: { files, attachments, args: {} },
    });

  it('finds the files a page names that it lacks, and hosts page.json doesn’t ask for', async () => {
    const answer = await check(
      {
        'index.html':
          '<link href="css/style.css" rel="stylesheet"><script type="module" src="app.js"></script><img src="assets/hero.webp"><a href="#top">Top</a>',
        'app.js':
          'import { chart } from "./lib/chart.js";\nfetch("https://api.open-meteo.com/v1");\nfetch("https://evil.example/x");',
        'css/style.css': 'body { background: url("../assets/bg.png"); }',
        'page.json': '{"network": ["api.open-meteo.com"]}',
      },
      ['assets/hero.webp'],
    );
    expect(answer).toMatchObject({
      text: [
        'app.js names lib/chart.js, which the page doesn’t have.',
        'css/style.css names assets/bg.png, which the page doesn’t have.',
        'app.js loads from evil.example, which page.json’s network doesn’t ask for: add it there, or keep the file in the page.',
      ].join('\n'),
    });
  });

  it('says when nothing is missing, and when the entry is', async () => {
    expect(await check({ 'index.html': '<h1>Hi</h1>' })).toMatchObject({
      text: 'Nothing missing: every file the page names is there.',
    });
    expect(await check({ 'page.json': '{"entry": "main.html"}' })).toMatchObject({
      text: 'Its entry, main.html, is missing.',
    });
  });
});

describe('the kinds agents get tools for', () => {
  it('gives Pages’ kind its guide and check_page', () => {
    const pages = SHIPPED.find((each) => each.id === PAGES_ID)!;
    const [kind] = agentKinds([
      { manifest: pages, shipped: true, files: SHIPPED_AGENT_FILES[PAGES_ID]! },
    ]);
    expect(kind).toMatchObject({
      kind: 'app.penmoss.pages/page',
      name: 'Page',
      pluginName: 'Pages',
      ext: 'page',
      guide: PAGE_GUIDE,
      shipped: true,
      notebooks: null,
    });
    expect(kind!.code.map((each) => each.name)).toEqual(['check_page']);
    const merged = mergeAgentKinds(
      new Map([
        ['Work', agentKinds([{ manifest: pages, shipped: false, files: new Map() }])],
        ['Home', agentKinds([{ manifest: pages, shipped: false, files: new Map() }])],
      ]),
    );
    expect(merged.map((each) => each.notebooks)).toEqual([['Work', 'Home']]);
  });

  it('ships Pages’ guide and tool beside its manifest, as the manifest names them', () => {
    const app = join(dirname(fileURLToPath(import.meta.url)), '../../../plugins/pages/public');
    const files = { 'guide.md': `${PAGE_GUIDE}\n`, 'tools/check.js': CHECK_PAGE };
    for (const [path, text] of Object.entries(files)) {
      const file = join(app, path);
      if (process.env['PENMOSS_WRITE_CONTRACTS'] === '1') {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      expect(existsSync(file) && readFileSync(file, 'utf8')).toBe(text);
    }
  });
});

describe('a plug-in’s tools that write (PEN-296 T5)', () => {
  const manifest = (
    parseManifest({
      id: 'com.example.cards',
      name: 'Cards',
      version: '1.0.0',
      api: 1,
      description: 'Cards.',
      author: 'Example',
      kinds: [
        {
          id: 'deck',
          name: 'Deck',
          icon: 'list',
          storage: 'files',
          extension: 'deck',
          viewer: 'v.html',
        },
      ],
      blocks: [
        {
          id: 'card',
          name: 'Card',
          source: 'card',
          picture: 'svg',
          editor: 'e.html',
          insert: { title: 'Card' },
          agentGuide: 'card.md',
        },
      ],
      tools: [
        {
          name: 'add_card',
          description: 'Adds a card.',
          module: 'add.js',
          writes: true,
          input: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] },
        },
        {
          name: 'flip_card',
          description: 'Flips.',
          module: 'flip.js',
          for: 'block:card',
          writes: true,
        },
        { name: 'peek_card', description: 'Peeks.', module: 'peek.js', for: 'block:card' },
      ],
    }) as { manifest: Manifest }
  ).manifest;
  const files = new Map([
    ['card.md', 'A card is one word.'],
    [
      'add.js',
      'export default ({ files, args }) => ({ text: "Added.", files: { "cards.txt": (files["cards.txt"] ?? "") + args.word + "\\n", "old.txt": null } })',
    ],
    ['flip.js', 'export default ({ source }) => ({ source: source.split("").reverse().join("") })'],
    ['peek.js', 'export default ({ source }) => ({ source: "ignored", text: source })'],
  ]);
  const plugin = { manifest, shipped: false, files };

  it('gives a kind’s tool’s files to write and remove', async () => {
    const [deck] = agentKinds([plugin]);
    const add = deck!.code[0]!;
    expect(add).toMatchObject({ name: 'add_card', writes: true, input: { required: ['word'] } });
    expect(
      await add.run({ files: { 'cards.txt': 'a\n' }, attachments: [], args: { word: 'b' } }),
    ).toEqual({
      text: 'Added.',
      change: { 'cards.txt': 'a\nb\n', 'old.txt': null },
    });
  });

  it('gives a block’s tool’s new source, only when it writes', async () => {
    const [card] = agentBlocks([plugin]);
    expect(card).toMatchObject({
      block: 'com.example.cards/card',
      id: 'card',
      source: 'card',
      guide: 'A card is one word.',
    });
    const [flip, peek] = card!.code;
    expect(await flip!.run({ source: 'abc', args: {} })).toEqual({ text: 'Done.', change: 'cba' });
    expect(await peek!.run({ source: 'abc', args: {} })).toEqual({
      text: '{"source":"ignored","text":"abc"}',
    });
  });
});
