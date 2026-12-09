import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// PEN-296 T5: Excalidraw's view in an agent's chat (an MCP App view, SEP-1865).

const drawn = vi.hoisted(() => ({ fail: false, sources: [] as string[] }));
vi.mock('../src/scene', () => ({
  renderScene: (source: string, options: { fonts?: boolean }) => {
    drawn.sources.push(`${source} fonts=${String(options.fonts)}`);
    return drawn.fail
      ? Promise.reject(new Error('bad'))
      : Promise.resolve('<svg id="drawn"></svg>');
  },
}));

const sent: Array<Record<string, unknown>> = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const fromHost = (data: unknown) =>
  window.dispatchEvent(new MessageEvent('message', { data, source: window.parent }));

let hello: Record<string, unknown> | undefined;

beforeAll(async () => {
  document.body.innerHTML = '<div id="drawing"></div><p id="note"></p>';
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
    },
  );
  vi.spyOn(window.parent, 'postMessage').mockImplementation((message: unknown) => {
    sent.push(message as Record<string, unknown>);
  });
  await import('../src/agent-view');
  hello = sent[0];
});

beforeEach(() => {
  sent.length = 0;
  drawn.sources = [];
  drawn.fail = false;
});

describe('Excalidraw’s view in an agent’s chat', () => {
  it('says hello as an MCP App, and is initialised once the client answers', async () => {
    expect(hello).toMatchObject({ jsonrpc: '2.0', id: 1, method: 'ui/initialize' });
    fromHost({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2026-01-26' } });
    expect(sent.at(-1)).toEqual({
      jsonrpc: '2.0',
      method: 'ui/notifications/initialized',
      params: {},
    });
    // A result with no drawing in it, before any drawing was shown, says so.
    fromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: {} },
    });
    await settle();
    expect(document.getElementById('note')!.textContent).toBe('This result holds no drawing.');
  });

  it('draws the source a tool’s result gives, without fonts, and asks for its height', async () => {
    fromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { content: [], structuredContent: { source: '{"type":"excalidraw"}' } },
    });
    await settle();
    expect(drawn.sources).toEqual(['{"type":"excalidraw"} fonts=false']);
    expect(document.querySelector('#drawing svg#drawn')).not.toBeNull();
    expect(sent.at(-1)).toMatchObject({ method: 'ui/notifications/size-changed' });
  });

  it('says when it can’t read a drawing', async () => {
    drawn.fail = true;
    fromHost({
      jsonrpc: '2.0',
      method: 'ui/notifications/tool-result',
      params: { structuredContent: { source: 'nope' } },
    });
    await settle();
    expect(document.getElementById('note')!.textContent).toBe(
      "This drawing's file couldn't be read.",
    );
  });

  it('answers teardown, and ignores messages from anything but its client', async () => {
    fromHost({ jsonrpc: '2.0', id: 7, method: 'ui/resource-teardown', params: { reason: 'gone' } });
    expect(sent.at(-1)).toEqual({ jsonrpc: '2.0', id: 7, result: {} });
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          method: 'ui/notifications/tool-result',
          params: { structuredContent: { source: 'x' } },
        },
        source: null,
      }),
    );
    await settle();
    expect(drawn.sources).toEqual([]);
  });
});
