/**
 * The drawing editor in its frame (PEN-296 T11): Excalidraw on the block's scene, answering the
 * app's Done with the drawing. Its tool and shape count go to the app's dialog in words
 * (`block.status`), for assistive technology and the tests, and are on `<body data-shapes
 * data-tool>` too.
 */
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { createRoot } from 'react-dom/client';
import { DRAWING_UNREADABLE, drawingNotSaved } from '@penmoss/core/drawing';
import { DrawingCanvas } from './DrawingCanvas';
import { saveDownloads } from './downloads';
import type { BlockOpen, Penmoss } from './penmoss';
import { parseScene, renderScene, takeDrawing } from './scene';

export async function run(penmoss: Penmoss): Promise<void> {
  const opened = (await penmoss.call('block.open')) as BlockOpen;
  if (opened.render) {
    // Render mode (PEN-296 T5): the picture of a drawing an agent wrote, and nothing shown.
    try {
      const svg = await renderScene(new TextDecoder().decode(opened.source ?? new Uint8Array()));
      await penmoss.call('block.done', {
        source: opened.source,
        picture: new TextEncoder().encode(svg),
      });
    } catch {
      await penmoss.call('block.cancel');
    }
    return;
  }
  let initial = null;
  if (opened.source) {
    try {
      initial = parseScene(new TextDecoder().decode(opened.source));
    } catch {
      await penmoss.call('ui.toast', { text: DRAWING_UNREADABLE, tone: 'error' });
      await penmoss.call('block.cancel');
      return;
    }
  }
  if (opened.saveFile) saveDownloads(penmoss);
  let api: ExcalidrawImperativeAPI | null = null;
  let busy = false;
  /** The words last sent: Excalidraw reports a change on every pointer move. */
  let said = '';
  const status = () => {
    const shapes = Number(document.body.dataset['shapes'] ?? 0);
    const tool = document.body.dataset['tool'] ?? 'selection';
    const editing = document.body.dataset['editing'] === 'yes' ? ', editing text' : '';
    const text = `${tool[0]!.toUpperCase()}${tool.slice(1)} tool, ${shapes} ${shapes === 1 ? 'shape' : 'shapes'}${editing}`;
    if (text === said) return;
    said = text;
    void penmoss.call('block.status', { text });
  };
  penmoss.on('block.finish', () => {
    if (!api || busy) return;
    busy = true;
    const excalidraw = api;
    void (async () => {
      await penmoss.call('block.saving', { saving: true });
      try {
        const drawn = await takeDrawing(excalidraw, opened.source === null);
        if (!drawn) {
          await penmoss.call('block.cancel');
          return;
        }
        const encoder = new TextEncoder();
        await penmoss.call('block.done', {
          source: encoder.encode(drawn.scene),
          picture: encoder.encode(drawn.svg),
        });
      } catch (error) {
        busy = false;
        await penmoss.call('block.saving', { saving: false });
        await penmoss.call('ui.toast', { text: drawingNotSaved(error), tone: 'error' });
      }
    })();
  });
  document.body.dataset['shapes'] = String(initial?.elements?.length ?? 0);
  document.body.dataset['tool'] = 'selection';
  // Nothing is said until Excalidraw's first change, which comes once it has mounted, focused
  // itself and loaded the scene (it says nothing while `isLoading`): said sooner, a key pressed
  // at "Selection tool" met an editor not yet there, and was lost (once on CI's emulator).
  createRoot(document.getElementById('root')!).render(
    <DrawingCanvas
      initial={initial}
      onApi={(instance) => {
        api = instance;
        // The tool Excalidraw has chosen, once its state has it: a toolbar tap is a React update,
        // so a touch sent before it lands meets the tool before (Android's test waits for it).
        instance.onChange((_elements, state) => {
          const editing = state.editingTextElement ? 'yes' : 'no';
          const body = document.body.dataset;
          const first = body['ready'] !== 'yes';
          body['ready'] = 'yes';
          if (!first && body['tool'] === state.activeTool.type && body['editing'] === editing) {
            return;
          }
          body['tool'] = state.activeTool.type;
          body['editing'] = editing;
          status();
        });
      }}
      onShapes={(count) => {
        document.body.dataset['shapes'] = String(count);
        if (document.body.dataset['ready'] === 'yes') status();
      }}
      saving={opened.saveFile}
    />,
  );
}
