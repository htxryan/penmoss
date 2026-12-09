/**
 * Plug-ins kept in a notebook (PEN-296 T2): folders in `.penmoss/plugins/`, read at the synced head
 * with their manifests, left alone by the engine's rendering.
 */
import { describe, expect, it } from 'vitest';
import { testNotebook } from './support/notebooks';

describe('plug-ins in .penmoss/plugins/', () => {
  it('lists each folder with its manifest, and reads a folder’s files', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    expect(await a.engine.notebookPlugins()).toEqual([]);
    await a.engine.sync();
    await nb.remote.commitAs(nb.branch, {
      '.penmoss/plugins/timeline/penmoss-plugin.json': '{"id":"com.example.timeline"}',
      '.penmoss/plugins/timeline/view.html': '<p>view</p>',
      '.penmoss/plugins/timeline/js/app.js': 'go()',
      '.penmoss/plugins/no-manifest/readme.md': 'hi',
      '.penmoss/plugins/Bad Folder/penmoss-plugin.json': '{}',
      '.penmoss/plugins/loose.json': '{}',
    });
    a.ops.createNote({ title: 'Plan', markdown: 'x' });
    await a.engine.sync();
    expect(await a.engine.notebookPlugins()).toEqual([
      { folder: 'no-manifest', manifest: null },
      { folder: 'timeline', manifest: '{"id":"com.example.timeline"}' },
    ]);
    // A frame's files (T3): the whole folder, and nothing for a name that isn't one.
    const files = await a.engine.pluginBundle('timeline');
    expect([...files.keys()].sort()).toEqual(['js/app.js', 'penmoss-plugin.json', 'view.html']);
    expect(new TextDecoder().decode(files.get('view.html'))).toBe('<p>view</p>');
    expect(await a.engine.pluginBundle('../notes')).toEqual(new Map());
    expect(await a.engine.pluginBundle('gone')).toEqual(new Map());
    // The engine renders around them and never removes them.
    expect(nb.files()).toContain('.penmoss/plugins/timeline/view.html');
  });

  it('adds and removes a plug-in folder as one pushed commit, which another device then sees', async () => {
    const nb = testNotebook();
    const a = await nb.open('A', { create: true });
    await a.engine.sync();
    const enc = new TextEncoder();
    await a.engine.setPluginFolder(
      'timeline',
      new Map([
        ['penmoss-plugin.json', enc.encode('{"id":"t"}')],
        ['view.html', enc.encode('<p>v</p>')],
      ]),
    );
    expect(nb.files().filter((p) => p.startsWith('.penmoss/plugins/'))).toEqual([
      '.penmoss/plugins/timeline/penmoss-plugin.json',
      '.penmoss/plugins/timeline/view.html',
    ]);
    expect(nb.remote.commits.get(nb.remote.branches.get(nb.branch)!)!.message).toMatch(
      /^Penmoss: add plug-in timeline \[skip ci\]\n\nPenmoss-Writer: /,
    );
    // Replaced: a file it no longer has goes.
    await a.engine.setPluginFolder(
      'timeline',
      new Map([['penmoss-plugin.json', enc.encode('{"id":"t2"}')]]),
    );
    expect(nb.files().filter((p) => p.startsWith('.penmoss/plugins/'))).toEqual([
      '.penmoss/plugins/timeline/penmoss-plugin.json',
    ]);
    const b = await nb.open('B');
    await b.engine.sync();
    expect(await b.engine.notebookPlugins()).toEqual([
      { folder: 'timeline', manifest: '{"id":"t2"}' },
    ]);
    // A's next sync takes its own commit like anyone's, and the notes still sync.
    a.ops.createNote({ title: 'After', markdown: 'x' });
    await a.engine.sync();
    expect(nb.rendered().has('After.md')).toBe(true);

    await b.engine.setPluginFolder('timeline', null);
    expect(nb.files().some((p) => p.startsWith('.penmoss/plugins/'))).toBe(false);
    await b.engine.setPluginFolder('timeline', null); // nothing to remove: no commit
    await expect(b.engine.setPluginFolder('../x', null)).rejects.toThrow(/can't name/);
    await expect(
      b.engine.setPluginFolder('x', new Map([['.hidden', new Uint8Array()]])),
    ).rejects.toThrow(/can't name/);
  });
});
