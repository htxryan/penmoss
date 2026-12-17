/**
 * A base shown inside a note (PEN-375): `![[Name.base]]`, `![[Name.base#View]]` or a ```` ```base ````
 * block. The note's editor draws it the same way on the Mac, the web and Android, from this one
 * shape, worked out by the Mac's and the web's page over their records and by Android's engine
 * page. `this` is the note it is in, as Obsidian has it. An embed only reads: its view tabs pick
 * what it shows there, a row opens its note, and Open Base opens the base.
 */
import type { PropertySchema } from '../properties';
import type { BaseDefinition, BaseView, JsonValue } from './definition';
import type { BaseFile } from './expr';
import { isList } from './expr/values';
import { displayText } from './export';
import { boardLanes, pictureOf, pictureSourceOf, type Picture } from './layouts';
import {
  layoutState,
  optionProperties,
  withColumns,
  withView,
  type LayoutState,
} from './plugin-views';
import { queryBase, queryJson, type QueryResult } from './query';
import { baseStats } from './stats';
import { isShownLayout, noteProperty } from './views';
import { parseBaseYaml } from './yaml';

/** How many rows an embed shows before “Showing 50 of 312 · Open Base”. */
export const EMBED_ROWS = 50;

/** What an embed asks for: a base by its name (a file embed) or a definition (a block). */
export type BaseEmbedRequest =
  | {
      readonly target: string;
      /** The view, by name: `#View` in the embed; the base's first when absent. */
      readonly view?: string | null;
      /** The note the embed is in: `this`. */
      readonly thisId?: string | null;
    }
  | {
      readonly yaml: string;
      readonly view?: string | null;
      readonly thisId?: string | null;
    };

/** One row as an embed draws it: its note, its title and each column's text. */
export interface BaseEmbedRow {
  readonly id: string;
  readonly title: string;
  readonly key?: string;
  /** Each column's text, by its id; a Select's or Multi-select's as its chips instead. */
  readonly cells: Readonly<Record<string, string>>;
  readonly chips?: Readonly<
    Record<string, readonly { readonly value: string; readonly colour: string | null }[]>
  >;
  /** A card's picture: an attachment or web address, or a colour. */
  readonly picture?: Picture;
}

export type BaseEmbed =
  | { readonly kind: 'missing'; readonly target: string }
  | { readonly kind: 'invalid'; readonly problems: readonly string[] }
  | {
      readonly kind: 'no-view';
      readonly view: string;
      readonly title: string;
      readonly baseId: string | null;
    }
  | {
      readonly kind: 'ok';
      /** The base's id (a file embed) or null (a block, which has no file of its own). */
      readonly baseId: string | null;
      readonly title: string;
      readonly views: readonly {
        readonly id: string;
        readonly name: string;
        readonly type: string;
      }[];
      readonly view: {
        readonly id: string;
        readonly name: string;
        readonly type: string;
        readonly settings: Readonly<Record<string, JsonValue>>;
      };
      /** The view's facts, as the base's header shows them: “24 Notes · 1 Filter”. */
      readonly stats: string;
      readonly columns: readonly { readonly id: string; readonly label: string }[];
      readonly rows: readonly BaseEmbedRow[];
      /** Each group's (or a Board's lane's) name and its rows' ids, when the view has them. */
      readonly groups:
        readonly { readonly label: string; readonly rows: readonly string[] }[] | null;
      readonly total: number;
      /** A plugin's layout: what its frame draws; absent for Penmoss's own. */
      readonly layout?: LayoutState;
    };

/** A base as a host lists it, to find a file embed's: its id, title and folder's path. */
export interface EmbeddableBase {
  readonly id: string;
  readonly title: string;
  readonly folder: string;
}

/** Whether an embed's target names a base: `Name.base`, with a folder or not. */
export const isBaseTarget = (target: string): boolean => /\.base$/i.test(target.trim());

/**
 * The base a file embed names, as Obsidian finds a file: by its path from the notebook's top, or
 * by its name alone when only one base has it (case aside). Null when none, or more than one.
 */
export function findEmbeddedBase<B extends EmbeddableBase>(
  target: string,
  bases: readonly B[],
): B | null {
  const wanted = target
    .trim()
    .replace(/\.base$/i, '')
    .replace(/^\/+/, '')
    .toLowerCase();
  if (wanted === '') return null;
  const pathOf = (base: B) =>
    (base.folder ? `${base.folder}/${base.title}` : base.title).toLowerCase();
  const byPath = bases.find((base) => pathOf(base) === wanted);
  if (byPath) return byPath;
  if (wanted.includes('/')) {
    const ending = bases.filter((base) => pathOf(base).endsWith(`/${wanted}`));
    return ending.length === 1 ? ending[0]! : null;
  }
  const named = bases.filter((base) => base.title.toLowerCase() === wanted);
  return named.length === 1 ? named[0]! : null;
}

/** A block's definition from its YAML; view ids are made from their order, so tabs stay put. */
export function embeddedDefinition(yaml: string): {
  readonly base: BaseDefinition | null;
  readonly problems: readonly string[];
} {
  let n = 0;
  const parsed = parseBaseYaml(yaml, () => `view-${++n}`);
  if (parsed.definition.views.length > 0)
    return { base: parsed.definition, problems: parsed.problems };
  return {
    base: null,
    problems: parsed.problems.length ? parsed.problems : ['The base has no views.'],
  };
}

/** What a host knows to work an embed out. */
export interface BaseEmbedInput {
  readonly base: BaseDefinition;
  readonly baseId: string | null;
  readonly title: string;
  readonly view?: string | null;
  readonly files: readonly BaseFile[];
  /** The note the embed is in, as a file: `this`. */
  readonly self: BaseFile | null;
  readonly schema: PropertySchema;
  readonly options?: Readonly<Record<string, readonly string[]>>;
  readonly titleOf: (id: string) => string;
  readonly now?: number;
  /** Plugins' layouts that are on here, by type, with their options (PEN-376). */
  readonly layouts?: ReadonlyMap<
    string,
    { readonly options: readonly { readonly key: string; readonly type: string }[] }
  >;
  readonly limit?: number;
}

const CHOICE = new Set(['select', 'multiselect']);

/** The embed, worked out: the view's rows as the editor draws them. */
export function baseEmbed(input: BaseEmbedInput): BaseEmbed {
  const { base, schema } = input;
  if (base.views.length === 0) return { kind: 'invalid', problems: ['The base has no views.'] };
  const wanted = input.view?.trim().toLowerCase();
  const view: BaseView | undefined = wanted
    ? base.views.find((each) => each.name.trim().toLowerCase() === wanted)
    : base.views[0];
  if (!view) {
    return { kind: 'no-view', view: input.view ?? '', title: input.title, baseId: input.baseId };
  }
  const layout = !isShownLayout(view.type) ? input.layouts?.get(view.type) : undefined;
  const queried = layout ? withColumns(view, optionProperties(view, layout.options)) : view;
  const result: QueryResult | null = queryBase({
    base: layout ? withView(base, queried) : base,
    view: view.id,
    files: input.files,
    this: input.self,
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...(input.options ? { options: input.options } : {}),
  });
  if (!result) return { kind: 'invalid', problems: ['The base has no views.'] };
  const limit = input.limit ?? EMBED_ROWS;
  const source = view.type === 'cards' ? pictureSourceOf(view) : ({ kind: 'none' } as const);
  const shown = result.rows.slice(0, limit);
  const rows: BaseEmbedRow[] = shown.map((row) => {
    const cells: Record<string, string> = {};
    let chips: Record<string, { value: string; colour: string | null }[]> | undefined;
    for (const column of result.columns) {
      const value = row.values[column.id] ?? null;
      const name = noteProperty(column.id);
      const entry = name ? schema[name] : undefined;
      if (entry && CHOICE.has(entry.type) && value !== null) {
        const values = (isList(value) ? value : [value])
          .map((each) => displayText(each))
          .filter(Boolean);
        (chips ??= {})[column.id] = values.map((each) => ({
          value: each,
          colour: entry.options?.find((option) => option.value === each)?.colour ?? null,
        }));
      }
      cells[column.id] =
        column.id === 'file.name' || column.id === 'file.basename'
          ? input.titleOf(row.file.id)
          : displayText(value);
    }
    const picture = source.kind === 'none' ? null : pictureOf(row, source);
    return {
      id: row.file.id,
      title: input.titleOf(row.file.id),
      ...(row.file.key ? { key: row.file.key } : {}),
      cells,
      ...(chips ? { chips } : {}),
      ...(picture ? { picture } : {}),
    };
  });
  const onPage = new Set(rows.map((row) => row.id));
  const lanes =
    view.type === 'kanban' && view.groupBy
      ? boardLanes(result, view, schema[noteProperty(view.groupBy.property) ?? '']?.options ?? [])
      : null;
  const groups = lanes
    ? lanes.map((lane) => ({
        label: lane.label,
        rows: lane.rows.map((row) => row.file.id).filter((id) => onPage.has(id)),
      }))
    : (result.groups?.map((group) => ({
        label: group.label,
        rows: group.rows.map((row) => row.file.id).filter((id) => onPage.has(id)),
      })) ?? null);
  const stats = baseStats(base, view, result, undefined, input.now).join(' · ');
  return {
    kind: 'ok',
    baseId: input.baseId,
    title: input.title,
    views: base.views.map((each) => ({ id: each.id, name: each.name, type: each.type })),
    view: { id: view.id, name: view.name, type: view.type, settings: view.settings ?? {} },
    stats,
    columns: result.columns
      .filter((column) => !layout || (view.order ?? ['file.name']).includes(column.id))
      .map((column) => ({ id: column.id, label: column.label })),
    rows,
    groups,
    total: result.total,
    ...(layout
      ? {
          layout: layoutState(
            queryJson(result, { limit }),
            view,
            input.titleOf,
            { id: input.baseId, title: input.title },
            { embedded: true, readOnly: true },
          ),
        }
      : {}),
  };
}
