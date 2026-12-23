/// <reference types="node" />
/**
 * AI Descriptions (PEN-161 T6, A1677, A1646): the phone offers and resets to what the Mac does.
 * Core's setting keys, default prompts and their tokens, Anthropic's models, the pauses, the words
 * both apps say about descriptions and the longest tag description are generated as Kotlin
 * (`AiDescriptionCore.kt`, PEN-222). Generate All's sentence is reimplemented, so its cases stay a
 * contract: `apps/android/contract/ai-descriptions-v1.json`, which the Kotlin
 * `AiDescriptionsContractTest` replays.
 *
 * After changing `packages/core/src/ai-description.ts`, write both again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/android-editor exec vitest run test/ai-descriptions-contract.test.ts`.
 */
import { writeContract } from '@penmoss/test-kit/contracts';
import { resolve } from 'node:path';
import {
  AI_DESCRIPTION_COPY,
  describeNotesWords,
  AI_DESCRIPTION_GLOBAL_SETTING,
  AI_DESCRIPTION_MODEL_SETTING,
  AI_DESCRIPTION_NOTEBOOK_SETTING,
  AI_DESCRIPTION_PAUSE_SETTING,
  AI_DESCRIPTION_PROMPT_SETTING,
  AI_DESCRIPTION_WHEN_SETTING,
  AI_PROVIDER_SETTING,
  AI_TAG_PROMPT_SETTING,
  ANTHROPIC_MODELS,
  DEFAULT_PAUSE_SECONDS,
  DEFAULT_PROMPT,
  DEFAULT_TAG_PROMPT,
  generateAllTagsWords,
  PAUSE_CHOICES_SECONDS,
  PROMPT_TOKENS,
  TAG_PROMPT_TOKENS,
} from '@penmoss/core/ai-description';
import {
  generated,
  kotlinFile,
  kotlinLiteral,
  kotlinString,
} from '@penmoss/core/node/kotlin-source';
import { TAG_DESCRIPTION_MAX } from '@penmoss/core/tags';
import { describe, expect, it } from 'vitest';
import contract from '../../contract/ai-descriptions-v1.json';

const KOTLIN = resolve(
  import.meta.dirname,
  '../../app/src/main/java/app/penmoss/ai/AiDescriptionCore.kt',
);

const INDENT = '    ';
const constant = (name: string, value: string | number) =>
  `${INDENT}const val ${name} = ${typeof value === 'string' ? kotlinString(value) : value}`;

function kotlin(): string {
  const tokens = (names: readonly string[]) => names.map((name) => `{{${name}}}`);
  const models = ANTHROPIC_MODELS.map(
    (model) => `${INDENT}${INDENT}${kotlinString(model.id)} to ${kotlinString(model.label)},\n`,
  ).join('');
  const body = [
    constant('NOTEBOOK_SETTING', AI_DESCRIPTION_NOTEBOOK_SETTING),
    constant('GLOBAL_SETTING', AI_DESCRIPTION_GLOBAL_SETTING),
    constant('WHEN_SETTING', AI_DESCRIPTION_WHEN_SETTING),
    constant('PAUSE_SETTING', AI_DESCRIPTION_PAUSE_SETTING),
    constant('MODEL_SETTING', AI_DESCRIPTION_MODEL_SETTING),
    constant('PROMPT_SETTING', AI_DESCRIPTION_PROMPT_SETTING),
    constant('TAG_PROMPT_SETTING', AI_TAG_PROMPT_SETTING),
    constant('PROVIDER_SETTING', AI_PROVIDER_SETTING),
    constant('DEFAULT_PAUSE_SECONDS', DEFAULT_PAUSE_SECONDS),
    `${INDENT}val PAUSE_CHOICES_SECONDS: List<Int> = ${kotlinLiteral([...PAUSE_CHOICES_SECONDS], INDENT)}`,
    `${INDENT}/** Anthropic's models, id to label, the fastest first. */\n${INDENT}val ANTHROPIC_MODELS: List<Pair<String, String>> = listOf(\n${models}${INDENT})`,
    constant('DEFAULT_PROMPT', DEFAULT_PROMPT),
    `${INDENT}val PROMPT_TOKENS: List<String> = ${kotlinLiteral(tokens(PROMPT_TOKENS), INDENT)}`,
    constant('DEFAULT_TAG_PROMPT', DEFAULT_TAG_PROMPT),
    `${INDENT}val TAG_PROMPT_TOKENS: List<String> = ${kotlinLiteral(tokens(TAG_PROMPT_TOKENS), INDENT)}`,
    `${INDENT}/** The words both apps say about descriptions (\`AI_DESCRIPTION_COPY\`). */\n${INDENT}val COPY: Map<String, String> = ${kotlinLiteral({ ...AI_DESCRIPTION_COPY }, INDENT)}`,
    constant('TAG_DESCRIPTION_MAX', TAG_DESCRIPTION_MAX),
  ].join('\n\n');
  return kotlinFile({
    pkg: 'app.penmoss.ai',
    writer: { package: '@penmoss/android-editor', test: 'test/ai-descriptions-contract.test.ts' },
    about: [
      'AI Descriptions as core keeps them (PEN-161, A1677, A1646): `packages/core/src/ai-description.ts`',
      'and `tags.ts`.',
    ],
    declarations: [`internal object AiDescriptionCore {\n${body}\n}`],
  });
}

describe('AI Descriptions', () => {
  it('AiDescriptionCore.kt is core’s keys, prompts, tokens, models, pauses and words', () => {
    expect(generated(KOTLIN, kotlin())).toBe(kotlin());
  });

  it('contract v1 holds Generate All’s and Describe Notes Now’s sentences for a few counts', () => {
    const expected = {
      version: 1,
      generateAll: [0, 1, 2].flatMap((count) =>
        [false, true].map((replace) => ({
          count,
          replace,
          words: generateAllTagsWords(count, replace),
        })),
      ),
      describeNotes: [0, 1, 2].map((count) => ({ count, words: describeNotesWords(count) })),
    };
    writeContract(resolve(import.meta.dirname, '../../contract/ai-descriptions-v1.json'), expected);
    expect(contract).toEqual(expected);
  });
});
