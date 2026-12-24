/**
 * Generic runtime parser & validator for declarative Android WebView bridge schemas (PEN-414 / T12).
 *
 * Replaces all hand-written TS parsers across `parse-to-editor.ts`, `comments-protocol.ts`,
 * `composer-protocol.ts`, `graph-protocol.ts`, and `plugin-protocol.ts` (~1,150 lines) with one
 * compact interpreter driven by `bridge-schema/*.ts`.
 */
import {
  fontSettingProblem,
  INTERFACE_FONT_SETTING,
  NOTE_FONT_SETTING,
  NOTE_FONT_SIZE_SETTING,
} from '@penmoss/core/fonts';
import { graphTuningOf } from '@penmoss/core/graph-tuning';
import { readSymbolList } from '@penmoss/core/line-symbols';
import { PROPERTY_LIMITS, PROPERTY_TYPES } from '@penmoss/core/properties';
import { normaliseTag } from '@penmoss/core/tags';
import { isRecord, isString } from '../guards';
import { BRIDGE_LIMITS, REGEX, WIRE_ENUMS } from './patterns';
import type {
  FieldSpec,
  FieldType,
  InvariantName,
  MessageSpec,
  ProtocolSpec,
  StructSpec,
} from './schema';

const FAIL = Symbol('fail');
type Fail = typeof FAIL;

const ALL_PROPERTY_TYPES: ReadonlySet<string> = new Set([...PROPERTY_TYPES, 'other']);
const SET_PROPERTY_TYPES: ReadonlySet<string> = new Set(PROPERTY_TYPES);

function isPropertyName(value: unknown): value is string {
  return isString(value) && value !== '' && [...value].length <= PROPERTY_LIMITS.name;
}

function isValidIsoDate(raw: string): boolean {
  if (!REGEX.DAY_PATTERN.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseBundleFiles(raw: unknown): (readonly [string, string])[] | Fail {
  if (!Array.isArray(raw) || raw.length > BRIDGE_LIMITS.MAX_FILES) return FAIL;
  let size = 0;
  const out: (readonly [string, string])[] = [];
  for (const entry of raw as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2) return FAIL;
    const [path, data] = entry as unknown[];
    if (!isString(path) || path.length > 500 || !isString(data)) return FAIL;
    size += data.length;
    if (size > BRIDGE_LIMITS.MAX_BUNDLE_CHARS) return FAIL;
    out.push([path, data]);
  }
  return out;
}

function parsePluginSettings(raw: unknown): Record<string, string | boolean> | Fail {
  if (!isRecord(raw)) return FAIL;
  const entries = Object.entries(raw);
  if (entries.length > 50) return FAIL;
  const out: Record<string, string | boolean> = {};
  for (const [key, value] of entries) {
    if (key.length > 64 || !REGEX.SETTING_ID.test(key)) return FAIL;
    if (typeof value === 'boolean' || (isString(value) && value.length <= 200)) out[key] = value;
    else return FAIL;
  }
  return out;
}

function parseStoredUpdates(
  raw: unknown,
  nonEmpty: boolean,
): { id: string; update: string }[] | Fail {
  if (!Array.isArray(raw)) return FAIL;
  if (nonEmpty && raw.length === 0) return FAIL;
  const out: { id: string; update: string }[] = [];
  for (const entry of raw as unknown[]) {
    if (!isRecord(entry)) return FAIL;
    const { id, update } = entry;
    if (!isString(id) || !isString(update) || !REGEX.BASE64.test(update)) return FAIL;
    out.push({ id, update });
  }
  return out;
}

function parseValue(
  raw: unknown,
  type: FieldType,
  structs: Readonly<Record<string, StructSpec>>,
): unknown {
  switch (type.kind) {
    case 'string': {
      if (!isString(raw)) return FAIL;
      if (type.minLen !== undefined && raw.length < type.minLen) return FAIL;
      if (type.maxLen !== undefined && raw.length > type.maxLen) return FAIL;
      if (type.nonBlank && !raw.trim()) return FAIL;
      if (type.pattern && !REGEX[type.pattern].test(raw)) return FAIL;
      if (type.oneOf && !type.oneOf.includes(raw)) return FAIL;
      if (type.prefix && !raw.startsWith(type.prefix)) return FAIL;
      if (type.httpUrl && !/^https?:\/\//i.test(raw)) return FAIL;
      if (type.propertyName && !isPropertyName(raw)) return FAIL;
      if (type.propertyType === 'set' && !SET_PROPERTY_TYPES.has(raw)) return FAIL;
      if (type.propertyType === 'all' && !ALL_PROPERTY_TYPES.has(raw)) return FAIL;
      if (
        type.canonicalTag &&
        (raw.length > BRIDGE_LIMITS.MAX_TAG_CHARS || normaliseTag(raw) !== raw)
      ) {
        return FAIL;
      }
      if (type.isoDate && !isValidIsoDate(raw)) return FAIL;
      return type.decodeTruncate !== undefined ? raw.slice(0, type.decodeTruncate) : raw;
    }
    case 'enum': {
      if (!isString(raw)) return FAIL;
      return (WIRE_ENUMS[type.enum] as readonly string[]).includes(raw) ? raw : FAIL;
    }
    case 'boolean': {
      if (typeof raw !== 'boolean') return FAIL;
      if (type.trueOnly && !raw) return FAIL;
      return raw;
    }
    case 'int': {
      if (typeof raw !== 'number' || !Number.isInteger(raw)) return FAIL;
      if (type.min !== undefined && raw < type.min) return FAIL;
      if (type.max !== undefined && raw > type.max) return FAIL;
      if (type.oneOf && !type.oneOf.includes(raw)) return FAIL;
      return raw;
    }
    case 'long': {
      if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) return FAIL;
      if (type.min !== undefined && raw < type.min) return FAIL;
      return raw;
    }
    case 'longString': {
      if (!isString(raw) || !/^-?\d+$/.test(raw)) return FAIL;
      return raw;
    }
    case 'double': {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return FAIL;
      if (type.min !== undefined && raw < type.min) return FAIL;
      if (type.max !== undefined && raw > type.max) return FAIL;
      if (type.hundredths && Math.abs(raw * 100 - Math.round(raw * 100)) >= 1e-9) return FAIL;
      return raw;
    }
    case 'jsonObject': {
      if (!isRecord(raw)) return FAIL;
      if (type.maxKeys !== undefined && Object.keys(raw).length > type.maxKeys) return FAIL;
      if (type.kindIn && !type.kindIn.includes(String(raw['kind']))) return FAIL;
      if (type.hasLayoutState && (!isRecord(raw['view']) || !Array.isArray(raw['rows']))) {
        return FAIL;
      }
      if (type.noForbiddenKeys?.some((k) => k in raw)) return FAIL;
      return raw;
    }
    case 'bundleFiles':
      return parseBundleFiles(raw);
    case 'storedUpdates':
      return parseStoredUpdates(raw, type.nonEmpty === true);
    case 'pluginSettings':
      return parsePluginSettings(raw);
    case 'lineSymbols':
      return readSymbolList(raw) ?? FAIL;
    case 'fontChoice': {
      if (raw === undefined || raw === null) return FAIL;
      const key = type.setting === 'interface' ? INTERFACE_FONT_SETTING : NOTE_FONT_SETTING;
      return fontSettingProblem(key, raw) === null ? raw : FAIL;
    }
    case 'fontSize': {
      if (raw === undefined || raw === null) return FAIL;
      return fontSettingProblem(NOTE_FONT_SIZE_SETTING, raw) === null ? raw : FAIL;
    }
    case 'ref': {
      const struct = structs[type.name];
      if (!struct) return FAIL;
      return parseStruct(raw, struct, structs);
    }
    case 'list': {
      if (!Array.isArray(raw)) return FAIL;
      if (type.filterCanonicalTags) {
        const out: string[] = [];
        for (const el of raw as unknown[]) {
          if (isString(el) && el.length <= BRIDGE_LIMITS.MAX_TAG_CHARS && normaliseTag(el) === el) {
            out.push(el);
          }
        }
        return out;
      }
      if (type.filterPropertyTypes) {
        if (!(raw as unknown[]).every(isString)) return FAIL;
        return (raw as string[]).filter((s) => SET_PROPERTY_TYPES.has(s));
      }
      if (type.minLen !== undefined && raw.length < type.minLen) return FAIL;
      if (type.maxLen !== undefined && raw.length > type.maxLen) {
        return type.dropAllOnInvalid ? [] : FAIL;
      }
      const out: unknown[] = [];
      for (const el of raw as unknown[]) {
        const parsed = parseValue(el, type.item, structs);
        if (parsed === FAIL) {
          if (type.dropInvalid) continue;
          if (type.dropAllOnInvalid) return [];
          return FAIL;
        }
        out.push(parsed);
      }
      return out;
    }
    case 'map': {
      if (!isRecord(raw)) return FAIL;
      const entries = Object.entries(raw);
      if (type.maxEntries !== undefined && entries.length > type.maxEntries) return FAIL;
      if (type.tsTransform === 'graphTuning') return graphTuningOf(raw);
      const out: Record<string, unknown> = {};
      for (const [k, v] of entries) {
        if (type.keyMinLen !== undefined && k.length < type.keyMinLen) return FAIL;
        if (type.keyMaxLen !== undefined && k.length > type.keyMaxLen) return FAIL;
        if (type.keyPattern && !REGEX[type.keyPattern].test(k)) return FAIL;
        const parsed = parseValue(v, type.value, structs);
        if (parsed === FAIL) return FAIL;
        out[k] = parsed;
      }
      return out;
    }
  }
}

function parseFields(
  obj: Readonly<Record<string, unknown>>,
  fields: readonly FieldSpec[],
  structs: Readonly<Record<string, StructSpec>>,
  out: Record<string, unknown>,
): boolean {
  for (const field of fields) {
    const presence = field.presence ?? 'required';
    const raw = obj[field.name];
    if (raw === undefined) {
      if (presence === 'required' || presence === 'nullable') return false;
      if (presence === 'nullableOrAbsent') {
        out[field.name] = null;
        continue;
      }
      // 'optional' | 'optionalEmit' | 'optionalDropInvalid': absent stays omitted in TS
      continue;
    }
    if (raw === null) {
      if (presence === 'nullable' || presence === 'nullableOrAbsent') {
        out[field.name] = null;
        continue;
      }
      if (presence === 'optionalDropInvalid') {
        out[field.name] = null;
        continue;
      }
      return false;
    }
    const parsed = parseValue(raw, field.type, structs);
    if (parsed === FAIL) {
      if (presence === 'optionalDropInvalid') continue;
      return false;
    }
    if (field.tsOmitEmpty && ((Array.isArray(parsed) && parsed.length === 0) || parsed === '')) {
      continue;
    }
    out[field.name] = parsed;
  }
  return true;
}

function checkInvariant(
  name: InvariantName | undefined,
  obj: Readonly<Record<string, unknown>>,
): boolean {
  if (!name) return true;
  switch (name) {
    case 'formatLinkHref':
      return obj['command'] === 'link'
        ? typeof obj['href'] === 'string'
        : obj['href'] === undefined;
    case 'noteContentEmptyWhenNotOk':
      return (
        obj['state'] === 'ok' || (Array.isArray(obj['updates']) && obj['updates'].length === 0)
      );
    case 'createdNoteIdMatches': {
      const note = obj['note'] as { id?: string } | undefined;
      return note?.id === obj['noteId'];
    }
    case 'createdPeriodicTitleMatches': {
      const note = obj['note'] as { title?: string } | undefined;
      return note?.title === obj['period'];
    }
    case 'baseEmbedTargetXorYaml':
      return (obj['target'] !== undefined) !== (obj['yaml'] !== undefined);
    case 'commentDeliveryReasonOnlyFailed':
      return obj['reason'] === undefined || obj['state'] === 'failed';
    case 'foundCountsAgree': {
      const count = obj['count'] as number;
      const current = obj['current'] as number;
      if ((obj['replaceable'] as number) > count) return false;
      return count === 0 ? current === -1 : current >= -1 && current < count;
    }
    case 'extractAskBothNullOrBothPresent':
      return (obj['request'] === null) === (obj['title'] === null);
    case 'pluginKindMatchesPluginId':
      return (
        typeof obj['kind'] === 'string' &&
        typeof obj['pluginId'] === 'string' &&
        obj['kind'].startsWith(`${obj['pluginId']}/`)
      );
    case 'blockPluginsTotalBundleSize': {
      const plugins = obj['plugins'] as readonly {
        files: readonly (readonly [string, string])[] | null;
      }[];
      let total = 0;
      for (const p of plugins) {
        if (!p.files) continue;
        for (const [, data] of p.files) total += data.length;
        if (total > BRIDGE_LIMITS.MAX_BUNDLE_CHARS) return false;
      }
      return true;
    }
  }
}

function parseStruct(
  raw: unknown,
  struct: StructSpec,
  structs: Readonly<Record<string, StructSpec>>,
): unknown {
  if (!isRecord(raw)) return FAIL;
  if (struct.structKind === 'graphScope') {
    const kind = raw['kind'];
    if (kind === 'global') return { kind: 'global' };
    if (kind !== 'local') return FAIL;
    const out: Record<string, unknown> = { kind: 'local' };
    if (!parseFields(raw, struct.fields, structs, out)) return FAIL;
    return out;
  }
  const out: Record<string, unknown> = {};
  if (!parseFields(raw, struct.fields, structs, out)) return FAIL;
  if (!checkInvariant(struct.invariant, out)) return FAIL;
  return out;
}

function parseSpecial(
  value: Readonly<Record<string, unknown>>,
  spec: MessageSpec,
  version: number,
  structs: Readonly<Record<string, StructSpec>>,
): Record<string, unknown> | null {
  if (spec.special === 'nestedTemplate') {
    const noteId = value['noteId'];
    if (!isString(noteId) || !REGEX.NOTE_ID.test(noteId)) return null;
    const tplRaw = value['template'];
    const fresh = value['fresh'];
    if (!isRecord(tplRaw) || typeof fresh !== 'boolean') return null;
    const tplOut: Record<string, unknown> = {};
    const tplFields = spec.fields.filter((fld) => fld.name !== 'fresh');
    if (!parseFields(tplRaw, tplFields, structs, tplOut)) return null;
    return { v: version, type: spec.type, noteId, template: tplOut, fresh };
  }
  if (spec.special === 'drawingShown') {
    const title = value['title'];
    if (title === null) {
      return typeof value['kept'] === 'boolean'
        ? { v: version, type: 'drawing', title: null, kept: value['kept'] }
        : null;
    }
    if (
      isString(title) &&
      title.trim().length > 0 &&
      title.length <= BRIDGE_LIMITS.MAX_DRAWING_TITLE &&
      typeof value['saving'] === 'boolean'
    ) {
      return { v: version, type: 'drawing', title, saving: value['saving'] };
    }
    return null;
  }
  return null;
}

/** Builds a fast O(1)-lookup parser function for a declarative `ProtocolSpec`. */
export function createProtocolParser<T>(spec: ProtocolSpec): (raw: string) => T | null {
  const byType = new Map<string, MessageSpec>();
  const uiByAction = new Map<string, MessageSpec>();
  for (const msg of spec.messages) {
    if (msg.special === 'pluginUi' && msg.action) {
      uiByAction.set(msg.action, msg);
    } else {
      byType.set(msg.type, msg);
    }
  }

  return (raw: string): T | null => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!isRecord(parsed) || parsed['v'] !== spec.version) return null;
    const type = parsed['type'];
    if (!isString(type)) return null;

    if (type === 'ui' && uiByAction.size > 0) {
      const action = parsed['action'];
      const msg = isString(action) ? uiByAction.get(action) : undefined;
      if (!msg) return null;
      const noteId = parsed['noteId'];
      if (!isString(noteId) || !REGEX.NOTE_ID.test(noteId)) return null;
      const out: Record<string, unknown> = { v: spec.version, type: 'ui', noteId, action };
      if (!parseFields(parsed, msg.fields, spec.structs, out)) return null;
      return out as T;
    }

    const msg = byType.get(type);
    if (!msg) return null;

    if (msg.special === 'nestedTemplate' || msg.special === 'drawingShown') {
      return parseSpecial(parsed, msg, spec.version, spec.structs) as T | null;
    }

    const out: Record<string, unknown> = { v: spec.version, type };
    if (msg.hasNoteId) {
      const noteId = parsed['noteId'];
      if (!isString(noteId) || !REGEX.NOTE_ID.test(noteId)) return null;
      out['noteId'] = noteId;
    }
    if (!parseFields(parsed, msg.fields, spec.structs, out)) return null;
    if (!checkInvariant(msg.invariant, out)) return null;
    return out as T;
  };
}
