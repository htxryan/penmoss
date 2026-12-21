/**
 * Declarative bridge schema DSL (PEN-414 / T12).
 *
 * One compact specification drives both:
 * 1. The generic TypeScript runtime parser/validator (`codec.ts`), and
 * 2. The Kotlin sealed-interface model + detekt-clean codec generator (`test/bridge-kotlin.test.ts`).
 */
import type { PatternName, WireEnumName } from './patterns';

type Presence =
  /** Required key, non-null value. */
  | 'required'
  /** Required key; JSON null maps to null and always emits null. */
  | 'nullable'
  /** Absent or JSON null maps to null; always emits null on wire. */
  | 'nullableOrAbsent'
  /** Absent omits on wire; if present, must NOT be null (and must validate). */
  | 'optional'
  /** Absent falls back to `ktDefault` on decode; ALWAYS emitted on wire. */
  | 'optionalEmit'
  /** Absent or invalid falls back to `ktDefault`/null on decode; ALWAYS emitted on wire. */
  | 'optionalDropInvalid';

export type FieldType =
  | {
      readonly kind: 'string';
      readonly pattern?: PatternName;
      readonly minLen?: number;
      readonly maxLen?: number;
      readonly nonBlank?: boolean;
      readonly oneOf?: readonly string[];
      readonly prefix?: string;
      readonly httpUrl?: boolean;
      readonly propertyName?: boolean;
      readonly propertyType?: 'set' | 'all';
      readonly canonicalTag?: boolean;
      readonly isoDate?: boolean;
      readonly encodeTruncate?: number;
      /** Truncate decoded string to maxLen instead of rejecting (e.g. NoteInfo.description). */
      readonly decodeTruncate?: number;
    }
  | { readonly kind: 'enum'; readonly enum: WireEnumName }
  | { readonly kind: 'boolean'; readonly trueOnly?: boolean }
  | {
      readonly kind: 'int';
      readonly min?: number;
      readonly max?: number;
      readonly oneOf?: readonly number[];
    }
  | { readonly kind: 'long'; readonly min?: number }
  | { readonly kind: 'longString' }
  | {
      readonly kind: 'double';
      readonly min?: number;
      readonly max?: number;
      readonly hundredths?: boolean;
    }
  | {
      readonly kind: 'jsonObject';
      readonly maxKeys?: number;
      readonly kindIn?: readonly string[];
      readonly hasLayoutState?: boolean;
      readonly noForbiddenKeys?: readonly string[];
    }
  | { readonly kind: 'bundleFiles' }
  | { readonly kind: 'storedUpdates'; readonly nonEmpty?: boolean }
  | { readonly kind: 'ref'; readonly name: string }
  | {
      readonly kind: 'list';
      readonly item: FieldType;
      readonly minLen?: number;
      readonly maxLen?: number;
      readonly encodeTruncate?: number;
      readonly filterCanonicalTags?: boolean;
      readonly filterPropertyTypes?: boolean;
      readonly dropInvalid?: boolean;
      readonly dropAllOnInvalid?: boolean;
    }
  | {
      readonly kind: 'map';
      readonly keyPattern?: PatternName;
      readonly keyMinLen?: number;
      readonly keyMaxLen?: number;
      readonly maxEntries?: number;
      readonly value: FieldType;
      readonly tsTransform?: 'graphTuning';
    }
  | { readonly kind: 'pluginSettings' }
  | { readonly kind: 'lineSymbols' }
  | { readonly kind: 'fontChoice'; readonly setting: 'interface' | 'note' }
  | { readonly kind: 'fontSize' };

export interface FieldSpec {
  /** Wire JSON property name. */
  readonly name: string;
  /** Kotlin property name when different from `name` (e.g. `interface` -> `interfaceFont`). */
  readonly ktName?: string;
  readonly type: FieldType;
  readonly presence?: Presence;
  /** Kotlin default value expression (e.g. `null`, `false`, `emptyList()`, `""`). */
  readonly ktDefault?: string;
  /** Omit from decoded TS object when empty/false/undefined (matches contract JSON). */
  readonly tsOmitEmpty?: boolean;
  /** Kotlin constructor parameter order override when wire order differs from Kotlin signature. */
  readonly ktOrder?: number;
}

export type InvariantName =
  | 'formatLinkHref'
  | 'noteContentEmptyWhenNotOk'
  | 'createdNoteIdMatches'
  | 'createdPeriodicTitleMatches'
  | 'baseEmbedTargetXorYaml'
  | 'commentDeliveryReasonOnlyFailed'
  | 'foundCurrentInRange'
  | 'extractAskBothNullOrBothPresent'
  | 'pluginKindMatchesPluginId'
  | 'blockPluginsTotalBundleSize';

type StructKind = 'record' | 'commentAuthor' | 'commentThread' | 'graphScope' | 'external';

export interface StructSpec {
  readonly name: string;
  readonly ktImport?: string;
  readonly structKind?: StructKind;
  /** Kotlin nesting parent (e.g. `FromEditor` for `FromEditor.NavTarget`). */
  readonly ktParent?: string;
  readonly family: MessageFamily;
  readonly fields: readonly FieldSpec[];
  readonly invariant?: InvariantName;
}

export type MessageFamily =
  'core' | 'parity' | 'comment' | 'composer' | 'drawing' | 'graph' | 'plugin';

type MessageSpecial =
  'nestedTemplate' | 'drawingShown' | 'commentDraftFromEditor' | 'pluginUi' | 'pluginShown';

export interface MessageSpec {
  /** Wire `type` discriminator value. */
  readonly type: string;
  /** Nested `action` discriminator for `FromPlugin.Ui` (`type: "ui"`). */
  readonly action?: string;
  /** Kotlin data class / data object name inside its sealed interface. */
  readonly ktClass: string;
  /** True for parameterless `data object` branches (`Preview`, `Ready`, `DataChanged`, etc.). */
  readonly ktObject?: boolean;
  readonly family: MessageFamily;
  /** True when the message carries a required `noteId: String` checked with `NOTE_ID`. */
  readonly hasNoteId?: boolean;
  /** True when `noteId` is declared as `override val noteId: String` (sub-sealed interfaces). */
  readonly overrideNoteId?: boolean;
  readonly fields: readonly FieldSpec[];
  readonly special?: MessageSpecial;
  readonly invariant?: InvariantName;
}

export interface ProtocolSpec {
  readonly version: number;
  readonly structs: Readonly<Record<string, StructSpec>>;
  readonly messages: readonly MessageSpec[];
}

export const f = {
  str: (opts: Omit<Extract<FieldType, { kind: 'string' }>, 'kind'> = {}): FieldType => ({
    kind: 'string',
    ...opts,
  }),
  enum: (name: WireEnumName): FieldType => ({ kind: 'enum', enum: name }),
  bool: (trueOnly = false): FieldType =>
    trueOnly ? { kind: 'boolean', trueOnly: true } : { kind: 'boolean' },
  int: (opts: Omit<Extract<FieldType, { kind: 'int' }>, 'kind'> = {}): FieldType => ({
    kind: 'int',
    ...opts,
  }),
  long: (min?: number): FieldType => (min === undefined ? { kind: 'long' } : { kind: 'long', min }),
  longStr: (): FieldType => ({ kind: 'longString' }),
  double: (opts: Omit<Extract<FieldType, { kind: 'double' }>, 'kind'> = {}): FieldType => ({
    kind: 'double',
    ...opts,
  }),
  jsonObj: (opts: Omit<Extract<FieldType, { kind: 'jsonObject' }>, 'kind'> = {}): FieldType => ({
    kind: 'jsonObject',
    ...opts,
  }),
  bundleFiles: (): FieldType => ({ kind: 'bundleFiles' }),
  storedUpdates: (nonEmpty = false): FieldType =>
    nonEmpty ? { kind: 'storedUpdates', nonEmpty: true } : { kind: 'storedUpdates' },
  ref: (name: string): FieldType => ({ kind: 'ref', name }),
  list: (
    item: FieldType,
    opts: Omit<Extract<FieldType, { kind: 'list' }>, 'kind' | 'item'> = {},
  ): FieldType => ({ kind: 'list', item, ...opts }),
  map: (
    value: FieldType,
    opts: Omit<Extract<FieldType, { kind: 'map' }>, 'kind' | 'value'> = {},
  ): FieldType => ({ kind: 'map', value, ...opts }),
  pluginSettings: (): FieldType => ({ kind: 'pluginSettings' }),
  lineSymbols: (): FieldType => ({ kind: 'lineSymbols' }),
  fontChoice: (setting: 'interface' | 'note'): FieldType => ({ kind: 'fontChoice', setting }),
  fontSize: (): FieldType => ({ kind: 'fontSize' }),
} as const;
