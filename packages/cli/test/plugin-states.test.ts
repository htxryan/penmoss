/**
 * `~/.penmoss/plugins.json` (A1953): every plugin starts off, Penmoss's own too, except that the
 * notebooks this machine already had when that rule came keep Pages, Excalidraw and the built-in
 * plugins (A1959) on, once.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PluginStatesFile } from '../src/plugins';

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'penmoss-plugin-states-'));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const entry = (localId: string, notebookId?: string) => ({
  name: localId,
  localId,
  remote: `https://github.com/example/${localId}.git`,
  branch: 'main',
  dir: '',
  writer: { kind: 'agent', label: 'CLI' },
  author: { name: 'A', email: 'a@example.com' },
  added: '2026-12-01T00:00:00Z',
  ...(notebookId ? { notebookId } : {}),
});

const on = (states: Record<string, { on: boolean }>) =>
  Object.keys(states).filter((id) => states[id]!.on);

const BUILT_IN = [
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

describe('plugins.json', () => {
  it('keeps Pages, Excalidraw and the built-in plugins on, once, for the notebooks this machine already had', async () => {
    await writeFile(
      join(home, 'notebooks.json'),
      JSON.stringify({ version: 1, notebooks: [entry('garden', 'NB1'), entry('quanta')] }),
    );
    // One turned off before stays off.
    await writeFile(
      join(home, 'plugins.json'),
      JSON.stringify({
        version: 1,
        notebooks: { quanta: { 'app.penmoss.pages': { on: false, permissions: [], network: [] } } },
      }),
    );
    const file = new PluginStatesFile(home);
    expect(on(await file.read('NB1'))).toEqual([
      'app.penmoss.pages',
      'app.penmoss.excalidraw',
      ...BUILT_IN,
    ]);
    expect(on(await file.read('quanta'))).toEqual(['app.penmoss.excalidraw', ...BUILT_IN]);
    const written = JSON.parse(await readFile(join(home, 'plugins.json'), 'utf8')) as {
      beganOff?: boolean;
    };
    expect(written.beganOff).toBe(true);

    // A notebook added since starts with every plugin off, and turning one off is kept.
    await writeFile(
      join(home, 'notebooks.json'),
      JSON.stringify({ version: 1, notebooks: [entry('garden', 'NB1'), entry('later', 'NB2')] }),
    );
    expect(await file.read('NB2')).toEqual({});
    await file.change('NB1', (states) => ({
      ...states,
      'app.penmoss.pages': { on: false, permissions: [], network: [] },
    }));
    expect(on(await new PluginStatesFile(home).read('NB1'))).toEqual([
      'app.penmoss.excalidraw',
      ...BUILT_IN,
    ]);
  });

  it('starts every plugin off on a machine with no notebooks yet', async () => {
    const file = new PluginStatesFile(home);
    expect(await file.read('NB1')).toEqual({});
    await writeFile(
      join(home, 'notebooks.json'),
      JSON.stringify({ version: 1, notebooks: [entry('garden', 'NB1')] }),
    );
    expect(await file.read('NB1')).toEqual({});
  });
});
