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
    ).toEqual(['kinds[0].viewer: must be a relative path inside the plug-in, such as viewer.html']);
    expect(problems({ ...minimal, permissions: ['everything'] })[0]).toMatch(
      /^permissions\[0\]: must be one of/,
    );
    expect(problems({ ...minimal, network: ['https://x.com/a'] })).toEqual([
      'network[0]: must be a host name such as api.example.com',
    ]);
    expect(
      problems({ ...minimal, commands: [{ id: 'go', title: 'Go', when: 'kind:other' }] }),
    ).toEqual(['commands[0].when: names no kind of this plug-in (other)']);
    expect(
      problems({ ...minimal, tools: [{ name: 'Check', description: 'x', module: 't.js' }] }),
    ).toEqual(['tools[0].name: must be snake_case, such as check_page']);
    expect(problems([])).toEqual(['(manifest): must be an object']);
  });

  it('refuses a manifest for a newer plug-in API, saying to update', () => {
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

  it('refuses a plug-in that adds nothing', () => {
    expect(problems({ ...minimal, kinds: [] })).toEqual([
      '(manifest): adds nothing: give it kinds, commands, panels, tools or blocks',
    ]);
  });
});
