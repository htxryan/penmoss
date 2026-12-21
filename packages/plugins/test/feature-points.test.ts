import { describe, expect, it } from 'vitest';
import mermaid from '@penmoss/plugin-mermaid/manifest';
import tokenCount from '@penmoss/plugin-token-count/manifest';
import lineSymbols from '../../../plugins/line-symbols/penmoss-plugin.json' with { type: 'json' };
import { pluginAdds } from '../src/describe';
import { parseManifest, type Manifest } from '../src/manifest';
import {
  checkCodeBlockAnswer,
  checkNoteFieldAnswer,
  codeBlockPlugins,
  featuresOn,
  MAX_CODE_BLOCK_SVG,
  noteFieldKey,
  noteFieldPlugins,
} from '../src/services';

// PEN-389: the three plugin points the app's own features became plugins through.

const base = {
  version: '1.0.0',
  api: 2,
  author: 'Penmoss',
  description: 'A plugin.',
};

function problems(json: unknown): string[] {
  const result = parseManifest(json);
  return result.ok ? [] : result.problems.map((p) => `${p.field}: ${p.message}`);
}

const read = (json: unknown): Manifest => {
  const result = parseManifest(json);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.manifest;
};

describe('codeBlocks, noteFields and features in penmoss-plugin.json', () => {
  it('reads the shipped manifests', () => {
    expect(read(mermaid).codeBlocks).toEqual([
      {
        language: 'mermaid',
        title: 'Mermaid Diagram',
        insert: {
          title: 'Diagram: Mermaid',
          command: 'editor.insert.mermaid',
          keywords: ['flowchart', 'chart', 'graph', 'sequence'],
        },
      },
    ]);
    expect(read(tokenCount).noteFields).toEqual([{ id: 'tokens', title: 'Token Count' }]);
    expect(read(lineSymbols).features).toEqual(['lineSymbols']);
  });

  it('refuses a code block or note field with no service, and a bad language', () => {
    const block = { language: 'plantuml', title: 'PlantUML Diagram' };
    expect(
      problems({ ...base, id: 'com.example.uml', name: 'UML', codeBlocks: [block] })[0],
    ).toMatch(/^service: is needed for/);
    expect(
      problems({
        ...base,
        id: 'com.example.uml',
        name: 'UML',
        service: 'service.html',
        codeBlocks: [{ ...block, language: 'Plant UML' }],
      }),
    ).toEqual([
      'codeBlocks[0].language: must be a fence’s language in lower case, such as mermaid',
    ]);
    expect(
      problems({
        ...base,
        id: 'com.example.words',
        name: 'Words',
        noteFields: [{ id: 'words', title: 'Long Words' }],
      })[0],
    ).toMatch(/^service: is needed for/);
  });

  it('keeps features to Penmoss’s own plugins, and to names it knows', () => {
    expect(
      problems({ ...base, id: 'com.example.jokes', name: 'Jokes', features: ['dadJokes'] })[0],
    ).toMatch(/^features: is for Penmoss’s own plugins/);
    expect(
      problems({ ...base, id: 'app.penmoss.jokes', name: 'Jokes', features: ['knockKnock'] }),
    ).toHaveLength(1);
    expect(
      problems({ ...base, id: 'app.penmoss.jokes', name: 'Jokes', features: ['dadJokes'] }),
    ).toEqual([]);
  });

  it('keeps insert.command to Penmoss’s own plugins and editor.insert.* ids', () => {
    const codeBlock = {
      language: 'uml',
      title: 'UML Diagram',
      insert: { title: 'Diagram: UML', command: 'editor.insert.uml' },
    };
    expect(
      problems({
        ...base,
        id: 'com.example.uml',
        name: 'UML',
        service: 'service.html',
        codeBlocks: [codeBlock],
      })[0],
    ).toMatch(/^codeBlocks\[0\]\.insert\.command: is for Penmoss’s own plugins/);
    expect(
      problems({
        ...base,
        id: 'app.penmoss.uml',
        name: 'UML',
        service: 'service.html',
        codeBlocks: [codeBlock],
      }),
    ).toEqual([]);
  });

  it('says what each adds in Settings → Plugins', () => {
    const adds = (json: unknown) =>
      pluginAdds({ manifest: read(json) } as Parameters<typeof pluginAdds>[0]);
    expect(adds(mermaid)).toBe('Mermaid Diagrams');
    expect(adds(tokenCount)).toBe('Token Count in a note’s facts');
    expect(adds(lineSymbols)).toBe('Line Symbols');
  });
});

describe('what the plugins on turn on', () => {
  const plugins = [mermaid, tokenCount, lineSymbols].map((json) => ({ manifest: read(json) }));

  it('gathers the features, code blocks and note fields of the plugins on', () => {
    expect([...featuresOn(plugins)]).toEqual(['lineSymbols']);
    expect([...featuresOn([])]).toEqual([]);
    expect([...codeBlockPlugins(plugins).keys()]).toEqual(['mermaid']);
    expect(noteFieldPlugins(plugins).map((each) => each.key)).toEqual([
      noteFieldKey('app.penmoss.token-count', 'tokens'),
    ]);
    expect(noteFieldKey('app.penmoss.token-count', 'tokens')).toBe(
      'plugin:app.penmoss.token-count/tokens',
    );
  });

  it('draws only an SVG under 2 MB, and says a block’s error in one short line', () => {
    expect(checkCodeBlockAnswer({ svg: '<svg viewBox="0 0 1 1"></svg>' })).toEqual({
      svg: '<svg viewBox="0 0 1 1"></svg>',
    });
    expect(checkCodeBlockAnswer({ svg: '<?xml version="1.0"?><svg></svg>' })).not.toBeNull();
    expect(checkCodeBlockAnswer({ svg: '<img src=x onerror=alert(1)>' })).toBeNull();
    expect(
      checkCodeBlockAnswer({ svg: `<svg>${'x'.repeat(MAX_CODE_BLOCK_SVG)}</svg>` }),
    ).toBeNull();
    expect(checkCodeBlockAnswer({ error: '  Parse error on line 2  ' })).toEqual({
      error: 'Parse error on line 2',
    });
    expect(checkCodeBlockAnswer({ error: 'x'.repeat(400) })).toEqual({ error: 'x'.repeat(300) });
    expect(checkCodeBlockAnswer('nope')).toBeNull();
  });

  it('shows a note fact only as one short line', () => {
    expect(checkNoteFieldAnswer({ text: ' 1,204 tokens ' })).toBe('1,204 tokens');
    expect(checkNoteFieldAnswer({ text: 'two\nlines' })).toBeNull();
    expect(checkNoteFieldAnswer({ text: 'x'.repeat(61) })).toBeNull();
    expect(checkNoteFieldAnswer({ text: '' })).toBeNull();
    expect(checkNoteFieldAnswer(null)).toBeNull();
  });
});
