import type { Checker } from './checker';
import type { BlockManifest, KindManifest, ToolArgument, ToolInput, ToolManifest } from './types';

const TOOL_NAME = /^[a-z][a-z0-9_]{2,47}$/;
const ARGUMENT_NAME = /^[a-z][A-Za-z0-9_]{0,39}$/;
/** The arguments the server gives a tool itself: the item or block, and the notebook. */
const RESERVED_ARGUMENTS = new Set(['id', 'noteId', 'block', 'notebook']);
const MAX_INPUT_JSON = 6_000;

/** One argument's schema, or a problem with it. */
function toolArgument(value: unknown, depth = 0): ToolArgument | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be an object';
  const record = value as Record<string, unknown>;
  const description = record['description'];
  if (description !== undefined && (typeof description !== 'string' || description.length > 300)) {
    return 'description must be a string of at most 300 characters';
  }
  const known = new Set([
    'type',
    'description',
    'enum',
    'maxLength',
    'minimum',
    'maximum',
    'items',
    'maxItems',
  ]);
  const extra = Object.keys(record).find((key) => !known.has(key));
  if (extra)
    return `has ${extra}, which Penmoss doesn’t check: use type, description, enum, maxLength, minimum, maximum, items or maxItems`;
  const words = description === undefined ? {} : { description };
  const count = (key: string) => {
    const n = record[key];
    return n === undefined || (typeof n === 'number' && Number.isFinite(n))
      ? null
      : `${key} must be a number`;
  };
  switch (record['type']) {
    case 'string': {
      const choices = record['enum'];
      if (
        choices !== undefined &&
        (!Array.isArray(choices) ||
          choices.length === 0 ||
          choices.length > 50 ||
          choices.some((c) => typeof c !== 'string'))
      ) {
        return 'enum must be a list of at most 50 strings';
      }
      const problem = count('maxLength');
      if (problem) return problem;
      return {
        type: 'string',
        ...words,
        ...(choices ? { enum: choices as string[] } : {}),
        ...(record['maxLength'] !== undefined ? { maxLength: record['maxLength'] as number } : {}),
      };
    }
    case 'integer':
    case 'number': {
      const problem = count('minimum') ?? count('maximum');
      if (problem) return problem;
      return {
        type: record['type'],
        ...words,
        ...(record['minimum'] !== undefined ? { minimum: record['minimum'] as number } : {}),
        ...(record['maximum'] !== undefined ? { maximum: record['maximum'] as number } : {}),
      };
    }
    case 'boolean':
      return { type: 'boolean', ...words };
    case 'object':
      return { type: 'object', ...words };
    case 'array': {
      if (depth > 1) return 'lists nest at most two deep';
      const items = toolArgument(record['items'], depth + 1);
      if (typeof items === 'string') return items.startsWith('lists ') ? items : `items ${items}`;
      const problem = count('maxItems');
      if (problem) return problem;
      return {
        type: 'array',
        ...words,
        items,
        ...(record['maxItems'] !== undefined ? { maxItems: record['maxItems'] as number } : {}),
      };
    }
    default:
      return 'type must be string, integer, number, boolean, array or object';
  }
}

/** A tool's `input`, checked: an object schema of named arguments. */
function toolInput(check: Checker, value: unknown, field: string): ToolInput | undefined {
  if (value === undefined) return { type: 'object', properties: {} };
  const input = check.object(value, field);
  if (!input) return undefined;
  if (JSON.stringify(input).length > MAX_INPUT_JSON) {
    check.fail(field, `must be at most ${MAX_INPUT_JSON} characters of JSON`);
    return undefined;
  }
  if (input['type'] !== 'object') {
    check.fail(`${field}.type`, 'must be object');
    return undefined;
  }
  const properties = check.object(input['properties'] ?? {}, `${field}.properties`);
  if (!properties) return undefined;
  const out: Record<string, ToolArgument> = {};
  let ok = true;
  const names = Object.keys(properties);
  if (names.length > 20) {
    check.fail(`${field}.properties`, 'must have at most 20 arguments');
    return undefined;
  }
  for (const name of names) {
    if (!ARGUMENT_NAME.test(name)) {
      check.fail(`${field}.properties.${name}`, 'must be a name such as maxCards');
      ok = false;
      continue;
    }
    if (RESERVED_ARGUMENTS.has(name)) {
      check.fail(`${field}.properties.${name}`, 'is given by Penmoss itself: name it otherwise');
      ok = false;
      continue;
    }
    const argument = toolArgument(properties[name]);
    if (typeof argument === 'string') {
      check.fail(`${field}.properties.${name}`, argument);
      ok = false;
    } else {
      out[name] = argument;
    }
  }
  const required = input['required'];
  if (
    required !== undefined &&
    (!Array.isArray(required) ||
      required.some((r) => typeof r !== 'string' || !Object.hasOwn(out, r)))
  ) {
    check.fail(`${field}.required`, 'must list arguments it declares');
    ok = false;
  }
  if (!ok) return undefined;
  return {
    type: 'object',
    properties: out,
    ...(Array.isArray(required) && required.length > 0 ? { required: required as string[] } : {}),
  };
}

export function parseTools(check: Checker, root: Record<string, unknown>): ToolManifest[] {
  const tools: ToolManifest[] = [];
  check.array(root, 'tools').forEach((value, i) => {
    const field = `tools[${i}]`;
    const tool = check.object(value, field);
    if (!tool) return;
    const toolName = check.string(tool, 'name', field, {
      max: 48,
      pattern: TOOL_NAME,
      patternText: 'must be snake_case, such as check_page',
    });
    const toolDescription = check.string(tool, 'description', field, { max: 1000 });
    const module = check.file(tool, 'module', field);
    const forWhat = check.string(tool, 'for', field, {
      optional: true,
      max: 60,
      pattern: /^(?:kind|block):[a-z0-9]+(?:-[a-z0-9]+)*$/,
      patternText: 'must be kind:<kind id> or block:<block id>',
    });
    const input = toolInput(check, tool['input'], `${field}.input`);
    const writes = tool['writes'];
    if (writes !== undefined && typeof writes !== 'boolean') {
      check.fail(`${field}.writes`, 'must be true or false');
    }
    if (toolName && toolDescription && module && input)
      tools.push({
        name: toolName,
        description: toolDescription,
        module,
        for: forWhat ?? '',
        input,
        writes: writes === true,
      });
  });
  const toolNames = new Set<string>();
  tools.forEach((t, i) => {
    if (toolNames.has(t.name)) check.fail(`tools[${i}].name`, `repeats “${t.name}”`);
    toolNames.add(t.name);
  });
  return tools;
}

/** Resolves each tool's target (`for`) against the plugin's kinds and blocks (PEN-296 T5). */
export function resolveToolTargets(
  check: Checker,
  tools: readonly ToolManifest[],
  kinds: readonly KindManifest[],
  blocks: readonly BlockManifest[],
): ToolManifest[] {
  return tools.map((tool, i) => {
    const field = `tools[${i}].for`;
    if (tool.for === '') {
      const first = kinds[0] ? `kind:${kinds[0].id}` : blocks[0] ? `block:${blocks[0].id}` : '';
      if (!first)
        check.fail(field, 'a tool works on an item of a kind, or a block: add one to the plugin');
      return { ...tool, for: first };
    }
    const [what, targetId] = tool.for.split(':') as [string, string];
    const found =
      what === 'kind'
        ? kinds.some((k) => k.id === targetId)
        : blocks.some((b) => b.id === targetId);
    if (!found)
      check.fail(
        field,
        `names no ${what === 'kind' ? 'kind' : 'block'} “${targetId}” of this plugin`,
      );
    return tool;
  });
}
