/**
 * Pure argument parsers and formatters shared by `LocalNotebook` parts, MCP tools, and the CLI:
 * `markdownMarks`, `propertiesOp`, and `set_property_schema`'s `readOptions` / `readRenames`.
 */
import { isRecord } from '@penmoss/core/guards';
import {
  cleanOptionValue,
  findOption,
  PROPERTY_OPTION_COLOURS,
  PROPERTY_OPTION_LIMITS,
  type PropertyOption,
  type PropertyOptionColour,
  type PropertyValue,
} from '@penmoss/core/properties';
import { MATCH_END, MATCH_START } from '@penmoss/core/search';
import { SETTABLE_PROPERTIES, unknownProperties, type EditOp } from '@penmoss/model/edit-engine';
import { fail, LocalError } from './catalog';

/** Marks as the MCP tools give them: `**bold**` for U+0002 … U+0003 (A118). */
export const markdownMarks = (text: string): string =>
  text.replaceAll(MATCH_START, '**').replaceAll(MATCH_END, '**');

/** Title, tags, description and custom properties as set_properties sets them (A16, A73, A1656, PEN-208). */
export function propertiesOp(input: {
  readonly title?: unknown;
  readonly tags?: unknown;
  readonly description?: unknown;
  readonly properties?: unknown;
}): EditOp {
  const keys = Object.keys(input).filter((key) => input[key as keyof typeof input] !== undefined);
  const unknown = keys.filter((key) => !SETTABLE_PROPERTIES.includes(key));
  if (unknown.length > 0) fail(unknownProperties(unknown));
  return {
    op: 'properties',
    ...(typeof input.title === 'string' ? { title: input.title } : {}),
    ...(Array.isArray(input.tags) ? { tags: input.tags as string[] } : {}),
    ...(typeof input.description === 'string' ? { description: input.description } : {}),
    ...(isRecord(input.properties)
      ? { properties: input.properties as Readonly<Record<string, PropertyValue>> }
      : {}),
  };
}

/** `set_property_schema`'s options: each `{ value, colour? }`, in order, once. */
export function readOptions(input: unknown, before: readonly PropertyOption[]): PropertyOption[] {
  if (!Array.isArray(input)) {
    throw new LocalError(422, 'invalid_options', 'options is a list of options, in order');
  }
  if (input.length > PROPERTY_OPTION_LIMITS.count) {
    throw new LocalError(
      422,
      'invalid_options',
      `A property has at most ${PROPERTY_OPTION_LIMITS.count} options`,
    );
  }
  const out: PropertyOption[] = [];
  for (const each of input) {
    const { value, colour } = (isRecord(each) ? each : {}) as {
      value?: unknown;
      colour?: unknown;
    };
    const text = typeof value === 'string' ? cleanOptionValue(value) : null;
    if (text === null) {
      throw new LocalError(422, 'invalid_options', 'Each option is { value } or { value, colour }');
    }
    if (findOption(out, text)) {
      throw new LocalError(422, 'invalid_options', `“${text}” is in options twice`);
    }
    if (colour !== undefined && !(PROPERTY_OPTION_COLOURS as readonly unknown[]).includes(colour)) {
      throw new LocalError(
        422,
        'invalid_options',
        `colour is one of ${PROPERTY_OPTION_COLOURS.join(', ')}`,
      );
    }
    const kept = findOption(before, text)?.colour;
    out.push({
      value: text,
      colour:
        (colour as PropertyOptionColour | undefined) ??
        kept ??
        PROPERTY_OPTION_COLOURS[out.length % PROPERTY_OPTION_COLOURS.length]!,
    });
  }
  return out;
}

/** `set_property_schema`'s renames: each an option it had, to one of the new options. */
export function readRenames(
  input: unknown,
  before: readonly PropertyOption[],
  options: readonly PropertyOption[],
): Record<string, string> {
  if (input === undefined) return {};
  if (!isRecord(input)) {
    throw new LocalError(422, 'invalid_renames', 'renames maps an option’s old text to its new');
  }
  const out: Record<string, string> = {};
  for (const [from, to] of Object.entries(input)) {
    const old = findOption(before, from);
    const now = typeof to === 'string' ? findOption(options, to) : undefined;
    if (!old) throw new LocalError(422, 'invalid_renames', `“${from}” isn’t one of its options`);
    if (!now) {
      throw new LocalError(422, 'invalid_renames', `Rename “${from}” to one of options`);
    }
    if (old.value !== now.value) out[old.value] = now.value;
  }
  return out;
}
