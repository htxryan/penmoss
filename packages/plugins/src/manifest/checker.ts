/** Shared manifest field checker and identifier patterns. */
import { FEATURE_PLUGIN_PREFIX } from '@penmoss/core/plugin-features';
import { titleCaseProblem } from '@penmoss/core/title-case';
import { validItemPath } from '@penmoss/model/item';
import type { ManifestProblem } from './types';

export const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const ITEM_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A fenced code block's language as a plugin may claim it. */
export const CODE_LANGUAGE = /^[a-z][a-z0-9+#.-]*$/;
/** A host name (no scheme, port or path), optionally `*.` for its subdomains. */
export const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const BLOCK_SOURCE = /^[a-z0-9]{1,10}$/;
/** Built-in insert command id (`editor.insert.<slug>`), reserved for `app.penmoss.*` plugins (A1960). */
const INSERT_COMMAND = /^editor\.insert\.[a-z][a-zA-Z0-9-]{0,39}$/;
/** A key as the app's shortcuts write it: modifiers, then one key (`Mod-Shift-ArrowUp`). */
export const KEY =
  /^(?:(?:Mod|Ctrl|Alt|Shift|Meta)-){1,4}(?:[a-z0-9.,;/\\[\]'`=-]|Arrow(?:Up|Down|Left|Right)|Enter|Backspace|Delete|Home|End|PageUp|PageDown|F(?:[1-9]|1[0-2]))$/;

export class Checker {
  readonly problems: ManifestProblem[] = [];

  fail(field: string, message: string): void {
    this.problems.push({ field, message });
  }

  object(value: unknown, field: string): Record<string, unknown> | null {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    this.fail(field, 'must be an object');
    return null;
  }

  string(
    record: Record<string, unknown>,
    key: string,
    field: string,
    options: { optional?: boolean; max?: number; pattern?: RegExp; patternText?: string } = {},
  ): string | undefined {
    const value = record[key];
    const name = field ? `${field}.${key}` : key;
    if (value === undefined && options.optional) return undefined;
    if (typeof value !== 'string' || value.trim() === '') {
      this.fail(name, 'must be a non-empty string');
      return undefined;
    }
    if (value.length > (options.max ?? 200)) {
      this.fail(name, `must be at most ${options.max ?? 200} characters`);
      return undefined;
    }
    if (options.pattern && !options.pattern.test(value)) {
      this.fail(name, options.patternText ?? 'is not in the right form');
      return undefined;
    }
    return value;
  }

  /** A name or title a person reads: Title Case, as the app's own words are. */
  title(record: Record<string, unknown>, key: string, field: string, max = 40): string | undefined {
    const value = this.string(record, key, field, { max });
    if (value === undefined) return undefined;
    const problem = titleCaseProblem(value.replace(/…$/, ''));
    if (problem) {
      this.fail(field ? `${field}.${key}` : key, `must be in Title Case (${problem})`);
      return undefined;
    }
    return value;
  }

  file(
    record: Record<string, unknown>,
    key: string,
    field: string,
    optional = false,
  ): string | undefined {
    const value = record[key];
    const name = `${field}.${key}`;
    if (value === undefined && optional) return undefined;
    if (!validItemPath(value)) {
      this.fail(name, 'must be a relative path inside the plugin, such as viewer.html');
      return undefined;
    }
    return value;
  }

  array(record: Record<string, unknown>, key: string): unknown[] {
    const value = record[key];
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
      this.fail(key, 'must be a list');
      return [];
    }
    return value;
  }

  strings(value: unknown, field: string, max = 20): string[] | undefined {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || v.length > 40)) {
      this.fail(field, 'must be a list of short strings');
      return undefined;
    }
    if (value.length > max) {
      this.fail(field, `must have at most ${max} entries`);
      return undefined;
    }
    return value as string[];
  }

  unique(ids: readonly (string | undefined)[], field: string, key = 'id'): void {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (id === undefined) return;
      if (seen.has(id)) this.fail(`${field}[${i}].${key}`, `repeats “${id}”`);
      seen.add(id);
    });
  }
}

export function checkWhen(
  check: Checker,
  when: unknown,
  field: string,
  kinds: ReadonlySet<string>,
): string | undefined {
  if (when === undefined) return undefined;
  if (typeof when !== 'string' || !/^kind:[a-z0-9-]+$/.test(when)) {
    check.fail(field, 'must be kind:<a kind id of this plugin>');
    return undefined;
  }
  if (!kinds.has(when.slice(5))) {
    check.fail(field, `names no kind of this plugin (${when.slice(5)})`);
    return undefined;
  }
  return when;
}

export function checkInsertCommand(
  check: Checker,
  spec: Record<string, unknown>,
  at: string,
  pluginId: string | undefined,
): string | undefined {
  if (spec['command'] === undefined) return undefined;
  const command = check.string(spec, 'command', at, {
    max: 60,
    pattern: INSERT_COMMAND,
    patternText: 'must be a built-in insert command id, such as editor.insert.mermaid',
  });
  if (command && pluginId && !pluginId.startsWith(FEATURE_PLUGIN_PREFIX)) {
    check.fail(
      `${at}.command`,
      'is for Penmoss’s own plugins: third-party inserts use their own command id',
    );
  }
  return command;
}
