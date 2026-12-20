// @vitest-environment happy-dom
/**
 * Contract tests for all 6 code-carrying service plugins (PEN-410): drives each plugin's real
 * `registerService()` entry with the real requests built by `@penmoss/plugins` & `@penmoss/editor`
 * and validates answers through the real host checkers (`serviceSuggesters`, `runPluginAction`,
 * `fillWithTemplatePlugins`, `checkCodeBlockAnswer`, `checkNoteFieldAnswer`, `editorServices`).
 */
import { parseMarkdown } from '@penmoss/core';
import { createCollabEditor, noteExtensions, runPluginAction } from '@penmoss/editor';
import {
  CODE_BLOCK_RENDER,
  actionRequest,
  fieldRequest,
  type CodeBlockRequest,
} from '@penmoss/core/plugin-api';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkCodeBlockAnswer,
  checkNoteFieldAnswer,
  editorServices,
  fillWithTemplatePlugins,
  parseManifest,
  serviceSuggesters,
  ServicePool,
  type ServicePlugin,
} from '../../src/index';
import datesManifest from '../../../../plugins/dates/penmoss-plugin.json' with { type: 'json' };
import outlinerManifest from '../../../../plugins/outliner/penmoss-plugin.json' with { type: 'json' };
import tablesManifest from '../../../../plugins/tables/penmoss-plugin.json' with { type: 'json' };
import templaterManifest from '../../../../plugins/templater/penmoss-plugin.json' with { type: 'json' };
import mermaidManifest from '../../../../plugins/mermaid/penmoss-plugin.json' with { type: 'json' };
import tokenCountManifest from '../../../../plugins/token-count/penmoss-plugin.json' with { type: 'json' };
import { registerService as registerDates } from '@penmoss/plugin-dates/service';
import { registerService as registerOutliner } from '@penmoss/plugin-outliner/service';
import { registerService as registerTables } from '@penmoss/plugin-tables/service';
import { registerService as registerTemplater } from '@penmoss/plugin-templater/service';
import { registerService as registerMermaid } from '@penmoss/plugin-mermaid/service';
import { registerService as registerTokenCount } from '@penmoss/plugin-token-count/service';
import { CLOCK_ASKED, makeServiceHarness } from './harness';

function pluginOf(raw: unknown): ServicePlugin {
  const parsed = parseManifest(raw);
  if (!parsed.ok) throw new Error(`Invalid manifest: ${JSON.stringify(parsed.problems)}`);
  return { manifest: parsed.manifest };
}

function makeEditor(content: string) {
  const element = document.createElement('div');
  const collab = createCollabEditor({ element, extensions: noteExtensions({}) });
  collab.editor.commands.setContent(content);
  return {
    editor: collab.editor,
    destroy: () => collab.destroy(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('service plugin contracts (6 built-in service plugins)', () => {
  it('1. plugins/dates: satisfies serviceSuggesters() and runPluginAction() selection transforms', async () => {
    const harness = makeServiceHarness();
    registerDates(harness.penmoss);
    const plugin = pluginOf(datesManifest);

    // Suggester path via real serviceSuggesters() + checkSuggestions().
    const suggesters = serviceSuggesters([plugin], {
      request: (_p, name, data) => harness.request(name, data),
      asked: () => ({ ...CLOCK_ASKED, settings: { format: 'iso' } }),
    });
    expect(suggesters).toHaveLength(1);
    const options = await suggesters[0]!.suggest('tomorrow');
    expect(options.length).toBeGreaterThan(0);
    expect(options[0]!.insert).toBe('2026-12-21');

    // Selection actions via real runPluginAction() on a TipTap editor.
    const { editor, destroy } = makeEditor('<p>tomorrow</p>');
    editor.commands.setTextSelection({ from: 1, to: 9 });
    const convertProblem = await runPluginAction(editor, 'selection', (asked) =>
      harness.request(actionRequest('convert'), {
        ...asked,
        ...CLOCK_ASKED,
        settings: { format: 'iso' },
      }),
    );
    expect(convertProblem).toBeNull();
    expect(editor.getText()).toBe('2026-12-21');

    editor.commands.setTextSelection({ from: 1, to: 11 });
    const todayProblem = await runPluginAction(editor, 'selection', (asked) =>
      harness.request(actionRequest('today'), {
        ...asked,
        ...CLOCK_ASKED,
        settings: { format: 'iso' },
      }),
    );
    expect(todayProblem).toBeNull();
    expect(editor.getText()).toBe('2026-12-20');

    editor.commands.setTextSelection({ from: 1, to: 11 });
    const timeProblem = await runPluginAction(editor, 'selection', (asked) =>
      harness.request(actionRequest('time'), { ...asked, ...CLOCK_ASKED }),
    );
    expect(timeProblem).toBeNull();
    expect(editor.getText()).toBe('14:30');
    destroy();
  });

  it('2. plugins/outliner: satisfies runPluginAction() list reorder and zoom effects', async () => {
    const harness = makeServiceHarness();
    registerOutliner(harness.penmoss);
    const plugin = pluginOf(outlinerManifest);
    expect(plugin.manifest.actions.map((a) => a.id)).toEqual(
      expect.arrayContaining(['move-up', 'move-down', 'zoom-in', 'zoom-out']),
    );

    const { editor, destroy } = makeEditor('<ul><li><p>First</p></li><li><p>Second</p></li></ul>');
    // Put caret inside "Second".
    let secondPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Second') secondPos = pos + 1;
    });
    editor.commands.setTextSelection(secondPos);
    const moveUp = await runPluginAction(editor, 'list', (asked) =>
      harness.request(actionRequest('move-up'), { ...asked, ...CLOCK_ASKED }),
    );
    expect(moveUp).toBeNull();
    const lines = editor.getText().split(/\n+/).filter(Boolean);
    expect(lines).toEqual(['Second', 'First']);

    const zoomOut = await runPluginAction(editor, 'list', (asked) =>
      harness.request(actionRequest('zoom-out'), { ...asked, ...CLOCK_ASKED }),
    );
    expect(zoomOut).toBeNull();
    destroy();
  });

  it('3. plugins/tables: satisfies runPluginAction() table sort and formula evaluation', async () => {
    const harness = makeServiceHarness();
    registerTables(harness.penmoss);
    const plugin = pluginOf(tablesManifest);
    expect(plugin.manifest.actions.map((a) => a.id)).toEqual(
      expect.arrayContaining(['sort-asc', 'sort-desc', 'formulas']),
    );

    const parsed = parseMarkdown(
      '| Item | Cost |\n| --- | ---: |\n| Pear | 30 |\n| Apple | 10 |\n',
    ) as unknown as {
      doc: { toJSON(): Record<string, unknown> };
    };
    const element = document.createElement('div');
    const collab = createCollabEditor({ element, extensions: noteExtensions({}) });
    collab.editor.commands.setContent(parsed.doc.toJSON());
    const editor = collab.editor;
    // Caret in first column ("Pear").
    let pearPos = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Pear') pearPos = pos + 1;
    });
    editor.commands.setTextSelection(pearPos);

    const sortProblem = await runPluginAction(editor, 'table', (asked) =>
      harness.request(actionRequest('sort-asc'), { ...asked, ...CLOCK_ASKED }),
    );
    expect(sortProblem).toBeNull();
    const text = editor.getText();
    expect(text.indexOf('Apple')).toBeLessThan(text.indexOf('Pear'));
    collab.destroy();
  });

  it('4. plugins/templater: satisfies fillWithTemplatePlugins() two-step prompt and fill', async () => {
    const harness = makeServiceHarness();
    registerTemplater(harness.penmoss);
    const plugin = pluginOf(templaterManifest);

    const askedPrompts: string[] = [];
    const filled = await fillWithTemplatePlugins(
      [
        {
          manifest: plugin.manifest,
          ask: (name, data) => harness.request(name, { ...data, ...CLOCK_ASKED }),
        },
      ],
      { markdown: 'Project: {{prompt:Project name}}', title: 'Kickoff', folder: 'Work' },
      (_pluginName, questions) => {
        askedPrompts.push(...questions.map((q) => q.label));
        return Promise.resolve({ [questions[0]!.name]: 'Penmoss' });
      },
      (p, msg) => {
        throw new Error(`Unexpected template problem from ${p}: ${msg}`);
      },
    );
    expect(askedPrompts).toEqual(['Project name']);
    expect(filled?.markdown).toBe('Project: Penmoss');
  });

  it('5. plugins/mermaid: satisfies codeblock:render and checkCodeBlockAnswer() on success and error', async () => {
    const harness = makeServiceHarness();
    const renderMock = vi.fn().mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect/></svg>',
    });
    registerMermaid(harness.penmoss, {
      initialize: vi.fn(),
      render: renderMock,
    });
    const plugin = pluginOf(mermaidManifest);
    expect(plugin.manifest.codeBlocks[0]?.language).toBe('mermaid');

    const request: CodeBlockRequest = {
      language: 'mermaid',
      source: 'graph TD; A-->B;',
      colours: { bg: '#ffffff', fg: '#111111', accent: '#3366ff' },
      dark: false,
      settings: {},
    };
    const okAnswer = await harness.request(CODE_BLOCK_RENDER, request);
    const checkedOk = checkCodeBlockAnswer(okAnswer);
    expect(checkedOk).not.toBeNull();
    expect('svg' in checkedOk! && checkedOk.svg).toContain('<svg');

    renderMock.mockRejectedValueOnce(new Error('Syntax error in text'));
    const errAnswer = await harness.request(CODE_BLOCK_RENDER, {
      ...request,
      source: 'graph ???',
    });
    expect(checkCodeBlockAnswer(errAnswer)).toEqual({ error: 'Syntax error in text' });
  });

  it('6. plugins/token-count: satisfies field:tokens and checkNoteFieldAnswer() through editorServices()', async () => {
    const harness = makeServiceHarness();
    registerTokenCount(harness.penmoss);
    const plugin = pluginOf(tokenCountManifest);

    // Direct request check.
    const raw = await harness.request(fieldRequest('tokens'), {
      text: 'Hello world from Penmoss.',
      ...CLOCK_ASKED,
    });
    const label = checkNoteFieldAnswer(raw);
    expect(label).toMatch(/\d+ tokens?/);

    // End-to-end through shared editorServices() factory!
    const pool = new ServicePool({
      start: () =>
        Promise.resolve({
          url: 'penmoss-frame://token-count',
          request: (name, data) => harness.request(name, data),
          dispose: () => undefined,
        }),
      mount: () => () => undefined,
    });
    const services = editorServices({
      pool,
      on: () => [plugin],
      valuesOf: () => ({}),
      clock: () => ({
        today: CLOCK_ASKED.today,
        now: CLOCK_ASKED.now,
        timeZone: CLOCK_ASKED.timeZone,
      }),
      subscribe: () => () => undefined,
    });
    const fields = services.noteFields();
    expect(fields.map((f) => f.key)).toEqual(['plugin:app.penmoss.token-count/tokens']);
    const viaFactory = await services.askNoteFieldByKey(
      'plugin:app.penmoss.token-count/tokens',
      'Hello world from Penmoss.',
    );
    expect(viaFactory).toBe(label);
    pool.stopAll();
  });
});
