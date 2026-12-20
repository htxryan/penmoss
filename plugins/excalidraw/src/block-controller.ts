/**
 * Excalidraw block-editor protocol controller (PEN-296 T11, PEN-410): handles `block.open`,
 * render mode, `block.finish` -> `block.saving` -> `block.done` / `block.cancel`, `block.status`,
 * and `ui.saveFile`, independent of Excalidraw's React canvas so contract tests can drive it
 * directly against `blockApi()`.
 */
import { DRAWING_UNREADABLE, drawingNotSaved } from '@penmoss/core/drawing';
import type { BlockOpen, PenmossFrame } from '@penmoss/core/plugin-api';
import { saveDownloads } from './downloads';

interface ParsedScene {
  readonly elements: readonly unknown[];
  readonly appState: Record<string, unknown>;
  readonly files: Record<string, unknown>;
}

/** A `.excalidraw` file's text as initial data; throws when it isn't one. */
function parseSceneJson(text: string): ParsedScene {
  const data = JSON.parse(text) as {
    type?: unknown;
    elements?: unknown;
    appState?: unknown;
    files?: unknown;
  };
  if (data?.type !== 'excalidraw' || !Array.isArray(data.elements)) {
    throw new Error('not an Excalidraw scene');
  }
  return {
    elements: data.elements,
    appState: (data.appState as Record<string, unknown> | undefined) ?? {},
    files: (data.files as Record<string, unknown> | undefined) ?? {},
  };
}

interface DrawnBlock {
  readonly scene: string;
  readonly svg: string;
}

export interface BlockEditorOps<Api> {
  readonly renderScene: (text: string) => Promise<string>;
  readonly takeDrawing: (api: Api, isNew: boolean) => Promise<DrawnBlock | null>;
  readonly mount: (
    initial: ParsedScene | null,
    saveFile: boolean,
    onApi: (api: Api) => void,
    onStatusChange: (tool: string, editing: boolean) => void,
    onShapes: (count: number) => void,
  ) => void;
}

export async function runBlock<Api>(
  penmoss: PenmossFrame,
  ops: BlockEditorOps<Api>,
): Promise<void> {
  const opened = (await penmoss.call('block.open')) as BlockOpen;
  if (opened.render) {
    // Render mode (PEN-296 T5): the picture of a drawing an agent wrote, and nothing shown.
    try {
      const svg = await ops.renderScene(
        new TextDecoder().decode(opened.source ?? new Uint8Array()),
      );
      await penmoss.call('block.done', {
        source: opened.source,
        picture: new TextEncoder().encode(svg),
      });
    } catch {
      await penmoss.call('block.cancel');
    }
    return;
  }
  let initial: ParsedScene | null = null;
  if (opened.source) {
    try {
      initial = parseSceneJson(new TextDecoder().decode(opened.source));
    } catch {
      await penmoss.call('ui.toast', { text: DRAWING_UNREADABLE, tone: 'error' });
      await penmoss.call('block.cancel');
      return;
    }
  }
  if (opened.saveFile) saveDownloads(penmoss);
  let api: Api | null = null;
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
    const current = api;
    void (async () => {
      await penmoss.call('block.saving', { saving: true });
      try {
        const drawn = await ops.takeDrawing(current, opened.source === null);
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
  ops.mount(
    initial,
    opened.saveFile,
    (instance) => {
      api = instance;
    },
    (tool, isEditing) => {
      const editing = isEditing ? 'yes' : 'no';
      const body = document.body.dataset;
      const first = body['ready'] !== 'yes';
      body['ready'] = 'yes';
      if (!first && body['tool'] === tool && body['editing'] === editing) return;
      body['tool'] = tool;
      body['editing'] = editing;
      status();
    },
    (count) => {
      document.body.dataset['shapes'] = String(count);
      if (document.body.dataset['ready'] === 'yes') status();
    },
  );
}
