/**
 * Plugin blocks on Android (PEN-296 T10, P12; drawings, PEN-189): the editor's `DrawingServices`
 * for the note's page, as apps/web/src/blocks is the Mac's. The block types are the plugins'
 * that are on here, which the app sends (`blockPlugins`); opening one shows its plugin's editor,
 * a runner frame sandboxed to scripts, over the note, under the note screen's drawing bar (its
 * title, Cancel and Done), whose Done or Cancel comes back as `finish`. Done stores the source and
 * its picture through the app, as any file, and the note points at the new pair. The frame never
 * gets the app's bridge: its origin is opaque, and only this page, the main frame, may speak.
 */
import type { DrawingFiles, DrawingServices } from '@penmoss/editor';
import {
  blockTypes,
  MANIFEST_FILE,
  parseManifest,
  PluginRegistry,
  SHIPPED,
  type PluginBlockType,
  type PluginStates,
} from '@penmoss/plugins';
import { renderBlockInPage, startBlockFrame, type FramePlatform } from '@penmoss/plugins/frame';
import { drawingMissing, DRAWING_EDITOR_UNLOADED } from '@penmoss/core/drawing';
import { notebookBundle, shippedAssets } from './plugin-bundle';
import type { BlockPluginEntry } from './plugin-protocol';
import type { DrawingShown } from './protocol';

/** The app's end of a block: its files, its drawing bar, and the frames' platform. */
export interface BlockHooks {
  /** A block's source file, from the phone (null when it isn't there). */
  source(path: string): Promise<Uint8Array | null>;
  /** Stores a file of the block; resolves with its attachment path, rejects when it can't. */
  store(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<string>;
  shown(state: DrawingShown): void;
  notice(message: string): void;
  /** A link the editor of plugin `pluginId` asked to open, which the app asks about first (A1820). */
  openLink(url: string, pluginId: string): void;
  readonly platform: FramePlatform;
  readonly document: Document;
}

/** The app's Done or Cancel on its drawing bar. */
type BlockFinish = 'done' | 'cancel';

/** How long a closing note waits for a block's Done to land (PEN-296 T5). */
export const BLOCK_SAVE_CLOSE_MS = 10_000;

export interface AndroidBlocks {
  readonly services: DrawingServices;
  /** The app's drawing bar: Done keeps the block, Cancel leaves the note as it was. */
  finish(action: BlockFinish): void;
  /** Whether a block's editor is open now. */
  open(): boolean;
  /**
   * A Done being saved (PEN-296 T5): resolves once its block has landed in the note; null when
   * none is. The note waits for it before it closes, so nothing drawn is lost.
   */
  saved(): Promise<void> | null;
  /** The plugins with blocks that are on here, as the app says; true when the types changed. */
  setPlugins(entries: readonly BlockPluginEntry[]): boolean;
}

interface Known {
  readonly types: readonly PluginBlockType[];
  /** A notebook plugin's files, by its id. */
  readonly files: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
}

/** The plugins the app says are on here, through the web's own rules, and notebook ones' files. */
export function registryOf(entries: readonly BlockPluginEntry[]): {
  readonly registry: PluginRegistry;
  readonly files: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
} {
  const ids = new Set(entries.map((entry) => entry.pluginId));
  const shipped = SHIPPED.filter((manifest) => ids.has(manifest.id));
  const files = new Map<string, ReadonlyMap<string, Uint8Array>>();
  const sources: { folder: string; manifest: string | null }[] = [];
  const states: Record<string, PluginStates[string]> = {};
  for (const manifest of SHIPPED) {
    // On here as the app said, with what it asks; every plugin is off until turned on, so a
    // shipped one the app sends needs its state too.
    states[manifest.id] = ids.has(manifest.id)
      ? { on: true, permissions: manifest.permissions, network: manifest.network }
      : { on: false, permissions: [], network: [] };
  }
  for (const entry of entries) {
    if (entry.files === null) continue;
    const bundle = notebookBundle(entry.files);
    const raw = bundle.get(MANIFEST_FILE);
    const text = raw ? new TextDecoder().decode(raw) : null;
    let parsed;
    try {
      parsed = text ? parseManifest(JSON.parse(text)) : null;
    } catch {
      parsed = null;
    }
    if (!parsed?.ok || parsed.manifest.id !== entry.pluginId) continue;
    files.set(entry.pluginId, bundle);
    sources.push({ folder: entry.pluginId, manifest: text });
    // On here, as the app said, allowed what it asks.
    states[entry.pluginId] = {
      on: true,
      permissions: parsed.manifest.permissions,
      network: parsed.manifest.network,
    };
  }
  return { registry: new PluginRegistry(shipped, sources, states), files };
}

/** The block types of the plugins the app says are on, through the web's own rules. */
function known(entries: readonly BlockPluginEntry[]): Known {
  const { registry, files } = registryOf(entries);
  return { types: blockTypes(registry), files };
}

export function androidBlocks(hooks: BlockHooks): AndroidBlocks {
  let plugins: Known = { types: [], files: new Map() };
  /** How the bar's Done or Cancel reaches the editor open now. */
  let current: { readonly finish: (action: BlockFinish) => void } | null = null;
  let busy = false;
  /** A Done being saved, until the note has its block. */
  let saving: Promise<void> | null = null;

  /** A block type's plugin's files: Penmoss's own from the app, a notebook's from the app. */
  const filesOf = (
    type: PluginBlockType,
  ): { assets: string } | { files: ReadonlyMap<string, Uint8Array> } | null => {
    if (!type.plugin.shipped) return { files: plugins.files.get(type.plugin.id) ?? new Map() };
    const assets = shippedAssets(type.plugin.id);
    return assets ? { assets } : null;
  };

  const services: DrawingServices = {
    types: () => plugins.types,
    // A block an agent made or changed (PEN-296 T5): drawn by its plugin where no one sees it.
    async render(asked, path): Promise<string | null> {
      const type = plugins.types.find((each) => each.id === asked.id);
      const files = type ? filesOf(type) : null;
      if (!type || !files) return null;
      try {
        const source = await hooks.source(path);
        if (!source) return null;
        const picture = await renderBlockInPage(hooks.document, {
          platform: hooks.platform,
          plugin: { id: type.plugin.id, name: type.plugin.manifest.name },
          grant: { network: type.plugin.manifest.network },
          ...files,
          entry: type.block.editor,
          source,
          picture: type.picture,
        });
        return picture ? await hooks.store(picture.slice(), `drawing.${type.picture}`) : null;
      } catch {
        return null;
      }
    },
    async edit(asked, path): Promise<DrawingFiles | null> {
      if (busy) return null;
      const type = plugins.types.find((each) => each.id === asked.id);
      if (!type) return null;
      busy = true;
      const title = `${path ? 'Edit' : 'New'} ${type.name}`;
      let shown = false;
      let kept: DrawingFiles | null = null;
      let dispose: (() => void) | null = null;
      let element: HTMLElement | null = null;
      let frame: HTMLIFrameElement | null = null;
      // A modal dialog: while it is open, focus stays in its frame, so its keys reach the editor
      // even when the note's editor takes focus back after putting the block in.
      const keepFocus = (event: FocusEvent) => {
        if (frame && element && !element.contains(event.target as Node)) frame.focus();
      };
      hooks.document.addEventListener('focusin', keepFocus);
      try {
        let source: Uint8Array | null = null;
        if (path) {
          source = await hooks.source(path);
          if (!source) {
            hooks.notice(drawingMissing('phone'));
            return null;
          }
        }
        const files = filesOf(type);
        if (!files) {
          hooks.notice(DRAWING_EDITOR_UNLOADED);
          return null;
        }
        const outcome = new Promise<DrawingFiles | null>((resolve) => {
          let finish: (() => boolean) | null = null;
          current = {
            finish: (action) => {
              // Done before the editor started has nothing to keep; once it has, the frame
              // answers (a second Done while the first is saved does nothing).
              if (action === 'cancel' || !finish) resolve(null);
              else finish();
            },
          };
          void (async () => {
            const started = await startBlockFrame({
              platform: hooks.platform,
              plugin: { id: type.plugin.id, name: type.plugin.manifest.name },
              grant: { network: type.plugin.manifest.network },
              ...files,
              entry: type.block.editor,
              open: { source, title, dark: hooks.platform.theme().dark },
              picture: type.picture,
              actions: {
                saving: (saving) => hooks.shown({ title, saving }),
                done: async (result) => {
                  let landed: () => void = () => undefined;
                  const save = new Promise<void>((done) => (landed = done));
                  saving = save;
                  try {
                    // Not stored: the frame says why, and stays open, so nothing drawn is lost.
                    const stored = await hooks.store(
                      result.source.slice(),
                      `drawing.${type.source}`,
                    );
                    const picture = await hooks.store(
                      result.picture.slice(),
                      `drawing.${type.picture}`,
                    );
                    resolve({
                      source: stored,
                      picture,
                      ...(result.alt ? { alt: result.alt } : {}),
                    });
                  } finally {
                    // The note's editor puts the block in before a timer's turn.
                    setTimeout(() => {
                      if (saving === save) saving = null;
                      landed();
                    }, 0);
                  }
                },
                cancel: () => resolve(null),
                status: (text) => {
                  if (!element) return;
                  element.setAttribute('aria-description', text);
                  element.dataset['status'] = text;
                },
              },
              ui: {
                toast: (text) => hooks.notice(text),
                openNote: () => undefined,
                openLink: (url) => hooks.openLink(url, type.plugin.id),
              },
            });
            dispose = started.dispose;
            if (!started.url) {
              hooks.notice(DRAWING_EDITOR_UNLOADED);
              resolve(null);
              return;
            }
            finish = started.finish;
            frame = hooks.document.createElement('iframe');
            frame.setAttribute('sandbox', 'allow-scripts');
            frame.title = title;
            frame.dataset['testid'] = 'drawing-editor-frame';
            frame.dataset['plugin'] = type.plugin.id;
            // The editor takes the keys at once.
            frame.addEventListener('load', () => frame?.focus());
            frame.src = started.url;
            element?.append(frame);
          })().catch(() => {
            hooks.notice(DRAWING_EDITOR_UNLOADED);
            resolve(null);
          });
        });
        element = hooks.document.createElement('div');
        element.className = 'drawing-editor android-drawing-editor';
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-modal', 'true');
        element.setAttribute('aria-label', title);
        element.dataset['testid'] = 'drawing-editor';
        element.dataset['block'] = type.id;
        hooks.document.body.append(element);
        shown = true;
        hooks.shown({ title, saving: false });
        kept = await outcome;
        return kept;
      } finally {
        hooks.document.removeEventListener('focusin', keepFocus);
        current = null;
        (dispose as (() => void) | null)?.();
        element?.remove();
        if (shown) hooks.shown({ title: null, kept: kept !== null });
        busy = false;
      }
    },
  };

  return {
    services,
    finish: (action) => current?.finish(action),
    open: () => busy,
    saved: () => saving,
    setPlugins: (entries) => {
      const before = plugins.types.map((type) => type.id).join('\n');
      plugins = known(entries);
      return plugins.types.map((type) => type.id).join('\n') !== before;
    },
  };
}
