/**
 * Plugins and templates (API 2, PEN-363), the same on the Mac, the web and Android: after core has
 * filled a template, each plugin on that fills templates (`templates.fill`) is asked to fill its
 * own placeholders, in turn; one may first ask the person questions, which the app shows. A new
 * note made in a folder asks the plugins that choose folder templates (`templates.folders`) which
 * template it starts from. A plugin that fails, is slow or answers wrongly is skipped: the
 * template as filled so far stands, and the app says so.
 */
import type { Manifest } from './manifest';

/** One plugin on, and how to ask its service something. */
export interface TemplatePlugin {
  readonly manifest: Pick<Manifest, 'id' | 'name' | 'templates'>;
  ask(name: string, data: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** A question a plugin asks before it fills a template (Templater's `{{prompt:…}}`). */
export interface TemplateQuestion {
  /** Its key in the answers. */
  readonly name: string;
  /** What the dialog shows, as the template wrote it. */
  readonly label: string;
  /** What the field starts with. */
  readonly value: string;
}

/** What a template is filled for. */
export interface TemplateFillInput {
  readonly markdown: string;
  /** The note's title. */
  readonly title: string;
  /** The folder the note is in, from the top (`Work/Meetings`), or null when not known. */
  readonly folder: string | null;
}

const MAX_QUESTIONS = 20;
const MAX_TEXT = 200;

/** A plugin's questions, checked; null when the answer holds none. */
function questionsOf(answer: Record<string, unknown>): TemplateQuestion[] | null {
  const raw = answer['ask'];
  if (!Array.isArray(raw)) return null;
  const out: TemplateQuestion[] = [];
  for (const each of raw.slice(0, MAX_QUESTIONS)) {
    if (!each || typeof each !== 'object') continue;
    const { name, label, value } = each as Record<string, unknown>;
    if (typeof name !== 'string' || !name || typeof label !== 'string') continue;
    out.push({
      name: name.slice(0, MAX_TEXT),
      label: label.slice(0, MAX_TEXT) || name.slice(0, MAX_TEXT),
      value: typeof value === 'string' ? value.slice(0, MAX_TEXT * 10) : '',
    });
  }
  return out.length > 0 ? out : null;
}

/** How the app asks the person a plugin's questions: the answers by name, or null to cancel. */
export type AskQuestions = (
  plugin: string,
  questions: readonly TemplateQuestion[],
) => Promise<Readonly<Record<string, string>> | null>;

/** The template filled by each plugin in turn; null when the person cancelled a question. */
export async function fillWithTemplatePlugins(
  plugins: readonly TemplatePlugin[],
  input: TemplateFillInput,
  askQuestions: AskQuestions,
  onProblem: (plugin: string, problem: string) => void,
): Promise<{ readonly markdown: string } | null> {
  let markdown = input.markdown;
  for (const plugin of plugins) {
    if (!plugin.manifest.templates?.fill) continue;
    const name = plugin.manifest.name;
    try {
      const request = { markdown, title: input.title, folder: input.folder };
      let answer = await plugin.ask('template:fill', request);
      const asked =
        answer && typeof answer === 'object'
          ? questionsOf(answer as Record<string, unknown>)
          : null;
      if (asked) {
        const answers = await askQuestions(name, asked);
        if (answers === null) return null;
        answer = await plugin.ask('template:fill', { ...request, answers });
      }
      const next = (answer as { markdown?: unknown } | null)?.markdown;
      if (typeof next !== 'string') throw new Error('Its answer has no markdown');
      markdown = next;
    } catch (error) {
      onProblem(name, error instanceof Error ? error.message : String(error));
    }
  }
  return { markdown };
}

/** A template a folder template can be, with its properties as the note holds them. */
export interface FolderTemplateCandidate {
  readonly id: string;
  readonly title: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

/**
 * The template a new note in `folder` starts from, as the first plugin on that chooses folder
 * templates answers (`{ template: <id> }`, or `{ template: null }` for none); null when none.
 */
export async function folderTemplateOf(
  plugins: readonly TemplatePlugin[],
  folder: string,
  templates: readonly FolderTemplateCandidate[],
  onProblem: (plugin: string, problem: string) => void,
): Promise<string | null> {
  if (templates.length === 0) return null;
  for (const plugin of plugins) {
    if (!plugin.manifest.templates?.folders) continue;
    try {
      const answer = (await plugin.ask('template:folder', { folder, templates })) as {
        template?: unknown;
      } | null;
      const id = answer?.template;
      if (typeof id === 'string' && templates.some((template) => template.id === id)) return id;
      if (id === null || id === undefined) continue;
      throw new Error('It named no template of the folder');
    } catch (error) {
      onProblem(plugin.manifest.name, error instanceof Error ? error.message : String(error));
    }
  }
  return null;
}
