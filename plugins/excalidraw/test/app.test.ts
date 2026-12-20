import { describe, expect, it, vi } from 'vitest';
import type { PenmossFrame } from '@penmoss/core/plugin-api';

// The drawing editor's words (`block.status`) say it is ready only once Excalidraw is: a key
// pressed at "Selection tool" before Excalidraw had mounted was lost (CI's emulator, #384).

type CanvasProps = {
  onApi: (api: {
    onChange: (listener: (elements: unknown[], state: unknown) => void) => void;
  }) => void;
  onShapes: (count: number) => void;
};
const canvas = vi.hoisted(() => ({ props: null as CanvasProps | null }));
vi.mock('../src/DrawingCanvas', () => ({
  DrawingCanvas: (props: CanvasProps) => {
    canvas.props = props;
    return null;
  },
}));

vi.mock('../src/scene', () => ({
  parseScene: () => null,
  renderScene: () => Promise.resolve(''),
  takeDrawing: () => Promise.resolve(null),
}));

describe('the drawing editor’s status', () => {
  it('says nothing until Excalidraw’s first change, then its tool and shapes', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const said: string[] = [];
    const penmoss: PenmossFrame = {
      call: (method, params) => {
        if (method === 'block.open')
          return Promise.resolve({ source: null, title: 'New', dark: false });
        if (method === 'block.status') said.push((params as { text: string }).text);
        return Promise.resolve(null);
      },
      on: () => () => {},
    };
    const { run } = await import('../src/app');
    await run(penmoss);
    await vi.waitFor(() => expect(canvas.props).not.toBeNull());
    // Excalidraw hands over its API in its constructor, before it has mounted.
    let changed: ((elements: unknown[], state: unknown) => void) | null = null;
    canvas.props!.onApi({ onChange: (listener) => (changed = listener) });
    canvas.props!.onShapes(0);
    expect(said).toEqual([]);
    // Its first change comes once it has mounted, focused itself and loaded the scene.
    changed!([], { activeTool: { type: 'selection' }, editingTextElement: null });
    expect(said).toEqual(['Selection tool, 0 shapes']);
    canvas.props!.onShapes(1);
    changed!([{}], { activeTool: { type: 'rectangle' }, editingTextElement: null });
    expect(said).toEqual([
      'Selection tool, 0 shapes',
      'Selection tool, 1 shape',
      'Rectangle tool, 1 shape',
    ]);
  });
});
