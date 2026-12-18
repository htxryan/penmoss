/**
 * The plugins that fill templates and choose folder templates (API 2, PEN-363), in the Mac app
 * and the web: the notebook's plugins on now, asked through their service frames. A problem is a
 * toast; the template as filled so far stands.
 */
import {
  fillWithTemplatePlugins,
  folderTemplateOf,
  type AskQuestions,
  type FolderTemplateCandidate,
  type TemplateFillInput,
  type TemplatePlugin,
} from '@penmoss/plugins';
import { askPluginService } from '../plugins/plugin-services';
import { plugins } from '../plugins/service';
import type { Source } from '../sources/registry';
import { showToast } from '../toasts/toasts';

export interface FilledTemplate {
  readonly markdown: string;
}

/** The notebook's plugins on now that do something with templates. */
function templatePlugins(source: Source): TemplatePlugin[] {
  return plugins
    .registryFor(source.id)
    .on()
    .filter((plugin) => plugin.manifest.templates)
    .map((plugin) => ({
      manifest: plugin.manifest,
      ask: (name, data) => askPluginService(source, plugin, name, data),
    }));
}

const problem = (plugin: string, text: string) =>
  showToast({
    text: `${plugin} couldn’t fill in the template: ${text}`,
    tone: 'error',
    testId: 'template-plugin-error',
  });

/** The template as the plugins fill it after core; null when a question was cancelled. */
export function fillWithPlugins(
  source: Source,
  input: TemplateFillInput,
  ask: AskQuestions,
): Promise<FilledTemplate | null> {
  const each = templatePlugins(source);
  if (each.length === 0) return Promise.resolve({ markdown: input.markdown });
  return fillWithTemplatePlugins(each, input, ask, problem);
}

/** Whether any plugin on chooses folder templates (New Note then asks it). */
export const choosesFolderTemplates = (source: Source): boolean =>
  templatePlugins(source).some((plugin) => plugin.manifest.templates?.folders);

/** The template a new note in `folder` starts from, as a plugin chooses; null for none. */
export function folderTemplate(
  source: Source,
  folder: string,
  templates: readonly FolderTemplateCandidate[],
): Promise<string | null> {
  return folderTemplateOf(templatePlugins(source), folder, templates, (plugin, text) =>
    showToast({
      text: `${plugin} couldn’t choose a template: ${text}`,
      tone: 'error',
      testId: 'template-plugin-error',
    }),
  );
}
