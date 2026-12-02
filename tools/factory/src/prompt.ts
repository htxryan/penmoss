/**
 * Prompts from `tools/factory/prompts/*.md`, filled in by `{{name}}`, and the sections the factory
 * adds to a round's or a planning session's message, from `prompts/rounds/*.md` (T24 of PEN-219:
 * no prompt text in the code).
 */
import { readFileSync } from 'node:fs';

export type PromptName = 'implement' | 'planning' | 'validate' | 'review';

export function promptTemplate(name: PromptName): string {
  return readFileSync(new URL(`../prompts/${name}.md`, import.meta.url), 'utf8');
}

/** Fills `{{name}}` placeholders; a missing value is an error, never left in the prompt. */
export function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replaceAll(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = values[key];
    if (value === undefined) throw new Error(`prompt placeholder {{${key}}} has no value`);
    return value;
  });
}

export type SectionName =
  | 'stale-main'
  | 'owner-comments'
  | 'owner-reply'
  | 'continue'
  | 'continue-note'
  | 'uncommitted'
  | 'release-note'
  | 'gate-feedback'
  | 'gate-refused'
  | 'rebase-conflict'
  | 'rebase-gate'
  | 'ci-repair'
  | 'review-round'
  | 'planning-comments'
  | 'planning-cleared'
  | 'planning-others'
  | 'planning-images'
  | 'planning-design-check'
  | 'planning-contract'
  | 'planning-main-moved';

/**
 * A section of a message to an agent, `prompts/rounds/<name>.md` filled with `values`. Its
 * `{{staleMain}}` is `stale-main.md` unless `values` says otherwise.
 */
export function section(name: SectionName, values: Readonly<Record<string, string>> = {}): string {
  const text = readFileSync(new URL(`../prompts/rounds/${name}.md`, import.meta.url), 'utf8');
  const staleMain =
    name === 'stale-main' || values['staleMain'] !== undefined
      ? {}
      : { staleMain: section('stale-main') };
  return fill(text, { ...staleMain, ...values }).trimEnd();
}
