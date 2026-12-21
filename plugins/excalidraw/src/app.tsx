/**
 * The drawing editor in its frame (PEN-296 T11): wires Excalidraw's React canvas into
 * `runBlock()` (`block-controller.ts`).
 */
import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from '@excalidraw/excalidraw/types';
import type { PenmossFrame } from '@penmoss/core/plugin-api';
import { createRoot } from 'react-dom/client';
import { DrawingCanvas } from './DrawingCanvas';
import { runBlock } from './block-controller';
import { renderScene, takeDrawing } from './scene';

export function run(penmoss: PenmossFrame): Promise<void> {
  return runBlock<ExcalidrawImperativeAPI>(penmoss, {
    renderScene,
    takeDrawing,
    mount: (initial, saveFile, onApi, onStatusChange, onShapes) => {
      createRoot(document.getElementById('root')!).render(
        <DrawingCanvas
          initial={initial as ExcalidrawInitialDataState | null}
          onApi={(instance) => {
            onApi(instance);
            instance.onChange((_elements, state) => {
              onStatusChange(state.activeTool.type, Boolean(state.editingTextElement));
            });
          }}
          onShapes={onShapes}
          saving={saveFile}
        />,
      );
    },
  });
}
