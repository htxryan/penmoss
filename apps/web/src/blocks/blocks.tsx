/**
 * Plug-in blocks (PEN-296 T10; drawings, PEN-28): the editor's `DrawingServices` for the app's
 * page. The block types are the notebook's plug-ins' that are on; opening one shows its plug-in's
 * editor over the window (BlockEditor), and Done stores the source and its picture as
 * attachments, content-addressed like any other (`attachments/<sha256>.excalidraw` and `.svg`),
 * and the note points at the new pair.
 */
import type { DrawingFiles, DrawingServices } from '@penmoss/editor';
import { blockTypes } from '@penmoss/plugins';
import { createRoot } from 'react-dom/client';
import { drawingMissing, DRAWING_EDITOR_UNLOADED } from '@penmoss/core/drawing';
import type { Source } from '../sources/registry';
import { plugins } from '../plugins/service';
import { pluginFiles } from '../plugins/frame/bundle';
import { frameHost, frameTheme, signFrame } from '../plugins/frame/frames';
import { renderBlockInPage } from '@penmoss/plugins/frame';
import { trackBlockSave } from './saves';
import { BlockEditor, type BlockStep } from './BlockEditor';

/** Where a block's files are kept: this device's attachment store (A1032). */
export interface BlockStore {
  bytes(src: string): Promise<Uint8Array<ArrayBuffer> | null>;
  addFile(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<{ readonly path: string }>;
}

/** Whether a block's editor is open in this window (one at a time). */
let open = false;

/** Whether a block's editor is open in this window now (it holds the window's history). */
export function blockEditorOpen(): boolean {
  return open;
}

export interface BlockServicesOptions {
  /** Shows a message about a block that couldn't be opened or saved. */
  readonly onError: (message: string) => void;
  /** Holds the app's shortcuts while a block's editor is open; returns the call that gives them back. */
  readonly suspendShortcuts?: () => () => void;
  /** The app's commands, which the editor's bar runs as the title bar does (its pin, R2-18). */
  readonly commands?: { run(id: string): unknown };
}

export function blockServices(
  source: Source,
  store: BlockStore,
  { onError, suspendShortcuts, commands }: BlockServicesOptions,
): DrawingServices {
  return {
    types: () => blockTypes(plugins.registryFor(source.id)),
    // A block an agent made or changed (PEN-296 T5): drawn by its plug-in where no one sees it.
    async render(asked, sourcePath): Promise<string | null> {
      const type = blockTypes(plugins.registryFor(source.id)).find((each) => each.id === asked.id);
      const grant = type ? plugins.grantOf(source.id, type.plugin.id) : null;
      if (!type || !grant) return null;
      try {
        const bytes = await store.bytes(sourcePath);
        if (!bytes) return null;
        const picture = await renderBlockInPage(document, {
          platform: {
            host: frameHost,
            sign: signFrame,
            theme: frameTheme,
            attachment: () => Promise.resolve(null),
          },
          plugin: { id: type.plugin.id, name: type.plugin.manifest.name },
          grant,
          entry: type.block.editor,
          ...(await pluginFiles(source, type.plugin)),
          source: bytes,
          picture: type.picture,
        });
        if (!picture) return null;
        return (await store.addFile(picture.slice(), `drawing.${type.picture}`)).path;
      } catch {
        return null;
      }
    },
    async edit(asked, sourcePath): Promise<DrawingFiles | null> {
      if (open) return null;
      const type = blockTypes(plugins.registryFor(source.id)).find((each) => each.id === asked.id);
      const grant = type ? plugins.grantOf(source.id, type.plugin.id) : null;
      if (!type || !grant) return null;
      open = true;
      let step: BlockStep | null = null;
      try {
        let bytes: Uint8Array | null = null;
        if (sourcePath) {
          bytes = await store.bytes(sourcePath);
          if (!bytes) {
            onError(drawingMissing('Mac'));
            return null;
          }
        }
        let files;
        try {
          files = await pluginFiles(source, type.plugin);
        } catch {
          onError(DRAWING_EDITOR_UNLOADED);
          return null;
        }
        const resume = suspendShortcuts?.();
        try {
          const outcome = await new Promise<{ files: DrawingFiles | null; step: BlockStep | null }>(
            (resolve) => {
              const host = document.createElement('div');
              host.className = 'drawing-editor-host';
              document.body.append(host);
              const root = createRoot(host);
              const close = (kept: DrawingFiles | null, went: BlockStep | null) => {
                root.unmount();
                host.remove();
                resolve({ files: kept, step: went });
              };
              root.render(
                <BlockEditor
                  type={type}
                  grant={grant}
                  files={files}
                  source={bytes}
                  onDone={async (result, went) => {
                    // Until the note has it: a window closing now waits (saves.ts).
                    let landed: () => void = () => undefined;
                    trackBlockSave(new Promise<void>((resolve) => (landed = resolve)));
                    // The note's editor puts the files in before a timer's turn (R2-18).
                    const land = () => setTimeout(landed, 0);
                    // Not stored: the frame says why, and stays open.
                    try {
                      const kept = await store.addFile(
                        result.source.slice(),
                        `drawing.${type.source}`,
                      );
                      const picture = await store.addFile(
                        result.picture.slice(),
                        `drawing.${type.picture}`,
                      );
                      close(
                        {
                          source: kept.path,
                          picture: picture.path,
                          ...(result.alt ? { alt: result.alt } : {}),
                        },
                        went,
                      );
                    } finally {
                      land();
                    }
                  }}
                  onCancel={() => close(null, null)}
                  {...(commands ? { commands } : {})}
                />,
              );
            },
          );
          step = outcome.step;
          return outcome.files;
        } finally {
          resume?.();
        }
      } finally {
        open = false;
        // The window goes once the note has the block: the note's editor puts the files in as
        // soon as this resolves, before a timer's turn (R2-18).
        if (step) {
          const go = step;
          setTimeout(() => window.history[go](), 0);
        }
      }
    },
  };
}
