/**
 * One platform-free factory for editor plugin services (`editorServices`, PEN-410): code-block
 * rendering, suggesters, note facts, editor actions, and template plugins, shared by web/Mac
 * (`apps/web/src/plugins/host/plugin-services.ts`) and Android
 * (`apps/android/editor/src/editor-plugins.ts`).
 */
import {
  CODE_BLOCK_RENDER,
  actionRequest,
  fieldRequest,
  type CodeBlockPicture,
  type CodeBlockRequest,
  type CodeBlockTheme,
  type EditorCodeBlock,
  type PluginClock,
  type PluginSettingsValues,
} from '@penmoss/core/plugin-api';
import {
  checkCodeBlockAnswer,
  checkNoteFieldAnswer,
  codeBlockPlugins,
  noteFieldPlugins,
  serviceSuggesters,
  type ServicePlugin,
  type ServicePool,
  type ServiceSuggester,
} from './services';
import type { TemplatePlugin } from './templates';

/** How long a plugin may take to draw a code block (Mermaid's first diagram loads Mermaid). */
const CODE_BLOCK_TIMEOUT_MS = 30_000;

/** Platform-specific dependencies supplied by web/Mac or Android to `editorServices()`. */
export interface EditorServicesAdapter<Plugin extends ServicePlugin = ServicePlugin> {
  readonly pool: ServicePool;
  readonly on: () => readonly Plugin[];
  readonly valuesOf: (plugin: Plugin) => PluginSettingsValues;
  readonly clock: () => PluginClock;
  readonly subscribe: (listener: () => void) => () => void;
}

/** One note fact a plugin works out, with its resolved key and owning plugin. */
export interface EditorNoteField<Plugin extends ServicePlugin = ServicePlugin> {
  readonly key: string;
  readonly id: string;
  readonly title: string;
  readonly plugin: Plugin;
}

/** Editor-facing plugin services structurally compatible with `@penmoss/editor`'s `PluginEditorServices`. */
export interface EditorServicesHandle<Plugin extends ServicePlugin = ServicePlugin> {
  readonly editor: {
    codeBlocks(): readonly EditorCodeBlock[];
    renderCodeBlock(
      language: string,
      source: string,
      theme: CodeBlockTheme,
    ): Promise<CodeBlockPicture>;
    suggesters(): readonly ServiceSuggester[];
    subscribe(listener: () => void): () => void;
  };
  noteFields(): readonly EditorNoteField<Plugin>[];
  askNoteField(field: EditorNoteField<Plugin>, text: string): Promise<string | null>;
  askNoteFieldByKey(key: string, text: string): Promise<string | null>;
  askAction(
    plugin: Plugin,
    actionId: string,
    snapshot: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
  askService(
    plugin: Plugin,
    name: string,
    data: Readonly<Record<string, unknown>>,
    timeoutMs?: number,
  ): Promise<unknown>;
  templatePlugins(): TemplatePlugin[];
}

export function editorServices<Plugin extends ServicePlugin>(
  adapter: EditorServicesAdapter<Plugin>,
): EditorServicesHandle<Plugin> {
  const askService = (
    plugin: Plugin,
    name: string,
    data: Readonly<Record<string, unknown>>,
    timeoutMs?: number,
  ) =>
    adapter.pool.request(
      plugin,
      name,
      { ...data, ...adapter.clock(), settings: adapter.valuesOf(plugin) },
      timeoutMs,
    );

  const noteFields = (): EditorNoteField<Plugin>[] =>
    noteFieldPlugins(adapter.on()).map(({ plugin, field, key }) => ({
      key,
      id: field.id,
      title: field.title,
      plugin,
    }));

  const askNoteField = async (
    field: EditorNoteField<Plugin>,
    text: string,
  ): Promise<string | null> => {
    const answer = await askService(field.plugin, fieldRequest(field.id), { text }).catch(
      () => null,
    );
    return checkNoteFieldAnswer(answer);
  };

  return {
    editor: {
      codeBlocks: () => [...codeBlockPlugins(adapter.on()).values()].map(({ block }) => block),
      renderCodeBlock: async (language, text, theme) => {
        const found = codeBlockPlugins(adapter.on()).get(language);
        if (!found) return { error: 'Its plugin is off' };
        const answer = await adapter.pool.request(
          found.plugin,
          CODE_BLOCK_RENDER,
          {
            language,
            source: text,
            colours: theme.colours,
            dark: theme.dark,
            settings: adapter.valuesOf(found.plugin),
          } satisfies CodeBlockRequest,
          CODE_BLOCK_TIMEOUT_MS,
        );
        return checkCodeBlockAnswer(answer) ?? { error: 'Its plugin gave no picture' };
      },
      suggesters: () => {
        const on = adapter.on();
        return serviceSuggesters(on, {
          request: (plugin, name, data) => adapter.pool.request(plugin, name, data),
          asked: (plugin) => ({ ...adapter.clock(), settings: adapter.valuesOf(plugin) }),
        });
      },
      subscribe: adapter.subscribe,
    },
    noteFields,
    askNoteField,
    askNoteFieldByKey: async (key, text) => {
      const found = noteFields().find((each) => each.key === key);
      return found ? askNoteField(found, text) : null;
    },
    askAction: (plugin, actionId, snapshot) =>
      askService(plugin, actionRequest(actionId), snapshot),
    askService,
    templatePlugins: () =>
      adapter
        .on()
        .filter((plugin) => plugin.manifest.templates)
        .map((plugin) => ({
          manifest: plugin.manifest,
          ask: (name, data) => askService(plugin, name, data),
        })),
  };
}
