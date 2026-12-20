// @vitest-environment happy-dom
/**
 * Contract tests for all 3 code-carrying UI frame plugins (PEN-410): drives each plugin's real
 * frame controller (`excalidraw`, `maps`, `pages`) against the real host API handler builders
 * (`blockApi`, `baseViewApi`, `itemApi`, `commentsApi`).
 */
import * as Y from '@y/y';
import { writeItemText } from '@penmoss/model/item';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseViewApi, type BaseViewState } from '../../src/frame/base-view-api';
import { blockApi, type BlockResult } from '../../src/frame/block-api';
import { commentsApi } from '../../src/frame/comments-api';
import { itemApi } from '../../src/frame/item-api';
import { parseManifest } from '../../src/index';
import mapsManifest from '../../../../plugins/maps/penmoss-plugin.json' with { type: 'json' };
import { startMap } from '@penmoss/plugin-maps/start';
import { startViewer } from '@penmoss/plugin-pages/start';
import { runBlock } from '@penmoss/plugin-excalidraw/controller';
import { makeFrameHarness } from './harness';

afterEach(() => {
  document.body.innerHTML = '';
  delete document.body.dataset['ready'];
  vi.restoreAllMocks();
});

const silentUi = {
  toast: () => undefined,
  openNote: () => undefined,
  openLink: () => Promise.resolve(false),
};

describe('UI frame plugin contracts (3 built-in frame plugins)', () => {
  it('7. plugins/excalidraw: satisfies blockApi() in render mode, edit finish/done, and unreadable cancel', async () => {
    const ops = {
      renderScene: () =>
        Promise.resolve('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>'),
      takeDrawing: () =>
        Promise.resolve({
          scene: JSON.stringify({ type: 'excalidraw', elements: [{ id: '1' }] }),
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect/></svg>',
        }),
      mount: (
        _initial: unknown,
        _saveFile: boolean,
        onApi: (api: { ok: true }) => void,
        onStatus: (tool: string, editing: boolean) => void,
      ) => {
        onApi({ ok: true });
        onStatus('rectangle', false);
      },
    };

    // Render mode: runBlock() decodes scene -> renders SVG -> calls block.done -> validated by blockApi().
    const rendered: BlockResult[] = [];
    const sceneBytes = new TextEncoder().encode(
      JSON.stringify({
        type: 'excalidraw',
        elements: [{ id: 'rect-1', type: 'rectangle', isDeleted: false }],
        appState: {},
        files: {},
      }),
    );
    const renderApi = blockApi({
      open: { source: sceneBytes, title: 'Diagram', dark: false, render: true },
      picture: 'svg',
      actions: {
        saving: () => undefined,
        done: (res) => {
          rendered.push(res);
          return Promise.resolve();
        },
        cancel: () => {
          throw new Error('should not cancel valid render');
        },
      },
      ui: silentUi,
    });
    const renderHarness = makeFrameHarness(renderApi.handlers);
    renderApi.started(renderHarness.startedFrame);
    await runBlock(renderHarness.penmoss, ops);
    expect(rendered).toHaveLength(1);
    expect(new TextDecoder().decode(rendered[0]!.picture)).toContain('<svg');

    // Edit mode: mount -> block.status -> block.finish -> block.saving -> block.done.
    const edited: BlockResult[] = [];
    const statuses: string[] = [];
    const savingFlags: boolean[] = [];
    const editApi = blockApi({
      open: { source: sceneBytes, title: 'Diagram', dark: false },
      picture: 'svg',
      actions: {
        saving: (busy) => savingFlags.push(busy),
        done: (res) => {
          edited.push(res);
          return Promise.resolve();
        },
        cancel: () => {
          throw new Error('should not cancel edit');
        },
        status: (text) => statuses.push(text),
      },
      ui: silentUi,
    });
    const editHarness = makeFrameHarness(editApi.handlers);
    editApi.started(editHarness.startedFrame);
    await runBlock(editHarness.penmoss, ops);
    expect(statuses).toEqual(['Rectangle tool, 1 shape']);
    expect(editApi.finish()).toBe(true);
    await vi.waitFor(() => expect(edited).toHaveLength(1));
    expect(savingFlags).toEqual([true]);

    // Unreadable scene: runBlock() toasts and cancels through blockApi().
    const toasts: string[] = [];
    let cancelled = 0;
    const badApi = blockApi({
      open: {
        source: new TextEncoder().encode('{not valid json'),
        title: 'Sketch',
        dark: false,
      },
      picture: 'svg',
      actions: {
        saving: () => undefined,
        done: () => Promise.resolve(),
        cancel: () => {
          cancelled += 1;
        },
      },
      ui: {
        ...silentUi,
        toast: (text) => toasts.push(text),
      },
    });
    const badHarness = makeFrameHarness(badApi.handlers);
    badApi.started(badHarness.startedFrame);
    await runBlock(badHarness.penmoss, ops);
    expect(cancelled).toBe(1);
    expect(toasts).toHaveLength(1);
  });

  it('8. plugins/maps: satisfies baseViewApi() for get, changed, openNote, and setSettings allowlist', async () => {
    const parsed = parseManifest(mapsManifest);
    if (!parsed.ok) throw new Error('Invalid maps manifest');
    const viewManifest = parsed.manifest.baseViews[0]!;

    document.body.innerHTML =
      '<div id="map"></div><div id="note"></div><button id="keep"></button>';
    const opened: Array<{ id: string; where: string }> = [];
    const savedSettings: Array<Record<string, unknown>> = [];
    let currentState: BaseViewState = {
      base: { id: 'base-1', title: 'Places' },
      view: {
        id: 'view-1',
        name: 'Map',
        type: viewManifest.type,
        settings: { coordinates: 'coordinates' },
      },
      columns: [],
      rows: [
        { id: 'note-london', title: 'London', values: { coordinates: '51.5, -0.12' } },
        { id: 'note-no-coords', title: 'Draft', values: {} },
      ],
      groups: null,
      total: 2,
      embedded: false,
      readOnly: false,
    };

    const api = baseViewApi({
      manifest: viewManifest,
      state: () => currentState,
      actions: {
        openNote: (id, where) => opened.push({ id, where }),
        setSettings: (settings) => savedSettings.push({ ...settings }),
      },
      ui: silentUi,
    });
    const harness = makeFrameHarness(api.handlers, { theme: { dark: false } });
    api.started(harness.startedFrame);

    // Run in fallback list mode (no WebGL in happy-dom) to test real baseView.get & openNote.
    await startMap(harness.penmoss, document, { createMap: () => null });
    expect(document.getElementById('note')?.textContent).toBe('1 note has no coordinates.');
    const openBtn = document.querySelector<HTMLButtonElement>('#map button.open');
    expect(openBtn?.textContent).toBe('London');
    openBtn?.click();
    await vi.waitFor(() => expect(opened).toEqual([{ id: 'note-london', where: 'here' }]));

    // Live update via baseView.changed clears the missing-coordinates notice.
    currentState = {
      ...currentState,
      rows: [currentState.rows[0]!],
    };
    api.changed();
    expect(document.getElementById('note')?.hidden).toBe(true);

    // Allowed option keys pass baseView.setSettings; undeclared keys are rejected by real host.
    await harness.penmoss.call('baseView.setSettings', {
      settings: { center: '51.5, -0.12', defaultZoom: 11 },
    });
    expect(savedSettings).toEqual([{ center: '51.5, -0.12', defaultZoom: 11 }]);
    await expect(
      harness.penmoss.call('baseView.setSettings', { settings: { notAnOption: true } }),
    ).rejects.toThrow(/not one of this layout|isn’t one of this layout/);
  });

  it('9. plugins/pages: satisfies itemApi() and commentsApi() on mount, fragment, and element comment', async () => {
    document.body.innerHTML =
      '<div id="stage"></div><div id="problems"></div><button id="pick" hidden></button>';

    const doc = new Y.Doc();
    writeItemText(doc, 'page.json', JSON.stringify({ width: 'desktop' }));
    writeItemText(doc, 'index.html', '<h1>Hello</h1>');

    const item = itemApi(doc, silentUi);

    const composed: unknown[] = [];
    const comments = commentsApi({
      doc,
      allowed: true,
      compose: (place) => {
        composed.push(place);
        return true;
      },
      reveal: () => true,
    });

    const pageRequests: unknown[] = [];
    const fragments: string[] = [];
    const outlined: string[] = [];
    const harness = makeFrameHarness(
      {
        ...item.handlers,
        ...comments.handlers,
        'frames.page': (params) => {
          pageRequests.push(params);
          return { url: 'penmoss-frame://page-preview', network: ['api.example.com'] };
        },
        'frames.fragment': (params) => {
          fragments.push((params as { fragment: string }).fragment);
          return null;
        },
        'frames.pick': () => ({
          selector: 'h1',
          text: 'Hello',
          tag: 'h1',
          file: 'index.html',
        }),
        'frames.outline': (params) => {
          outlined.push((params as { selector: string }).selector);
          return null;
        },
      },
      { context: { item: { title: 'Dashboard' } } },
    );

    await startViewer(harness.penmoss, document);
    expect(document.body.dataset['ready']).toBe('yes');
    expect(pageRequests).toHaveLength(1);
    expect(document.getElementById('problems')?.textContent).toContain('Reaches api.example.com');
    const iframe = document.querySelector<HTMLIFrameElement>('iframe[data-testid="page-frame"]');
    expect(iframe?.src).toBe('penmoss-frame://page-preview');
    expect(iframe?.title).toBe('Dashboard');
    // comments.list succeeded -> Comment on an Element button is enabled.
    expect((document.getElementById('pick') as HTMLButtonElement).hidden).toBe(false);

    // Fragment navigation forwards to frames.fragment.
    harness.emit('item.fragment', { fragment: 'section-2' });
    await vi.waitFor(() => expect(fragments).toEqual(['section-2']));

    // Comment on an Element command calls frames.pick -> real commentsApi().comments.compose.
    harness.emit('command', { id: 'comment-element' });
    await vi.waitFor(() => expect(composed).toHaveLength(1));

    // Selecting a comment thread outlines its element in the page frame.
    harness.emit('comments.show', { place: { element: { selector: '#chart' } } });
    await vi.waitFor(() => expect(outlined).toEqual(['#chart']));

    item.dispose();
    doc.destroy();
  });
});
