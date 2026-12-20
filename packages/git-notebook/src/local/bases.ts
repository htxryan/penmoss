/**
 * A base's screen and its changes (PEN-271), for a client that draws a base without running
 * the engine itself: Android's engine page answers its Compose screens with these, and agents
 * (T9) read and change bases through the same calls. The query, the properties, the filter
 * trees, a Board's lanes and Cards' pictures are worked out here, by the same code as the Mac's
 * page, so the phone only draws.
 */
import {
  type BaseDefinition,
  type BaseFile,
  type BaseNote,
  type BaseProperty,
  type ConditionKind,
  type FilterGroup,
  type GuidedChoice,
  type GuidedSource,
  type QueryJson,
  type QueryResult,
  type Value,
  BUILT_IN_SUMMARIES,
  CONDITION_OPS,
  CONDITION_OP_NAMES,
  baseFilesOf,
  baseStats,
  columnWidth,
  findProperty,
  baseProperties,
  baseYaml,
  boardLanes,
  csvOf,
  directionWords,
  emptyBase,
  filterTree,
  folderFilter,
  formulaCheck,
  guidedBase,
  guidedFacts,
  laneKind,
  laneValue,
  noteProperty,
  opTakesValue,
  parseBaseYaml,
  pictureOf,
  pictureSourceOf,
  propertyConditionKind,
  propertyLabel,
  queryBase,
  queryJson,
  sourceName,
  tableText,
  toJson,
  treeExpression,
  baseEmbed,
  embeddedDefinition,
  findEmbeddedBase,
  layoutState,
  optionProperties,
  withColumns,
  withView,
  type LayoutState,
  type BaseEmbed,
} from '@penmoss/core/bases';
import {
  type PropertySchema,
  type PropertyValue,
  isChoiceType,
  optionValuesOf,
} from '@penmoss/core/properties';
import { ulid } from '@penmoss/core/ids';
import * as Y from '@y/y';
import { folderPath } from '@penmoss/core/workspace';
import { readBase, writeBase } from '@penmoss/model/base';
import { setTitle } from '@penmoss/model/note';
import {
  type BaseChange,
  BaseChangeError,
  applyBaseChange,
  findView,
  folderByPath,
  newNotePlace,
  newNoteProperties,
} from '@penmoss/model/base-edit';
import { addPropertyOptions, readPropertySchema, readWorkspace } from '@penmoss/model/workspace';
import { storedNotePath } from '../names';
import { LocalError, type NoteCatalog, type NoteInfo } from './catalog';
import type { LocalNoteWrites } from './note-writes';

/** A property as the screen's sheets need it: its kind of condition and its sort's words. */
interface ScreenProperty extends BaseProperty {
  readonly kind: ConditionKind;
  /** What Properties says beside it: Text, Select, File Fact, Formula … */
  readonly sourceName: string;
  /** Its sort's two directions: A to Z and Z to A, Low to High … */
  readonly directions: readonly [string, string];
}

/** A Board's lane as the phone draws it: its value, its name, its cards on this page. */
interface ScreenLane {
  readonly key: PropertyValue;
  readonly label: string;
  readonly count: number;
  readonly rows: readonly string[];
}

/** A card's picture: an attachment or web address, or a colour. */
type ScreenPicture =
  | { readonly kind: 'image'; readonly src: string }
  | { readonly kind: 'colour'; readonly colour: string };

/** Everything a base's screen draws for one of its views. */
export interface BaseScreen extends QueryJson {
  readonly base: { readonly id: string; readonly title: string };
  readonly definition: BaseDefinition;
  readonly properties: readonly ScreenProperty[];
  /** The filter builder's trees, for All Views and for this view, and each as one formula. */
  readonly filters: {
    readonly all: FilterGroup;
    readonly view: FilterGroup;
    readonly allText: string;
    readonly viewText: string;
  };
  /** Each row's note title (a row's name). */
  readonly titles: Readonly<Record<string, string>>;
  /** A Board's lanes, when the view is one and has a grouping. */
  readonly lanes?: readonly ScreenLane[];
  /** What moving a card does: sets the property, moves the note, or nothing. */
  readonly laneKind?: 'property' | 'folder' | 'fixed';
  /** Cards' pictures by row, when the view shows them. */
  readonly pictures?: Readonly<Record<string, ScreenPicture>>;
  /** Every folder, for Is In and Base Settings' New Notes Go In. */
  readonly folders: readonly { readonly id: string; readonly path: string }[];
  /** The notebook's property schema: each Select's options and colours, for the chips. */
  readonly schema: PropertySchema;
  /** The built-in summaries a column can pick, then the base's own. */
  readonly summaryNames: readonly string[];
  /** Each kind of condition's operators in the builder's order, named, and whether each takes a value. */
  readonly operators: Readonly<
    Record<
      string,
      readonly { readonly op: string; readonly label: string; readonly takesValue: boolean }[]
    >
  >;
  /** Each column's width in pixels, as the Mac's Table draws it. */
  readonly widths: Readonly<Record<string, number>>;
  /** The view's facts for the header (PEN-278), as the Mac shows them: "61 Notes", "1 Filter"… */
  readonly stats: readonly string[];
  /** Where New Note puts a note now. */
  readonly newNote: {
    readonly folderId: string | null;
    readonly name: string;
    readonly automatic: boolean;
  };
}

/** What `LocalBases` needs of its notebook. */
export interface BaseHost {
  readonly notes: NoteCatalog;
  readonly writes: LocalNoteWrites;
  readonly clock: () => number;
}

export class LocalBases {
  constructor(private readonly host: BaseHost) {}

  private get workspace() {
    return this.host.notes.workspace;
  }

  private schema(): PropertySchema {
    return readPropertySchema(this.workspace);
  }

  /** Each Select's options in order, for sorting and grouping. */
  private optionOrder(schema: PropertySchema): Record<string, readonly string[]> {
    const out: Record<string, readonly string[]> = {};
    for (const [name, entry] of Object.entries(schema)) {
      if (isChoiceType(entry.type)) {
        Object.defineProperty(out, name, {
          value: (entry.options ?? []).map((option) => option.value),
          enumerable: true,
        });
      }
    }
    return out;
  }

  private base(id: string): { doc: ReturnType<NoteCatalog['require']>['doc']; info: NoteInfo } {
    const found = this.host.notes.require(id);
    if (found.info.kind !== 'base') {
      throw new LocalError(422, 'not_a_base', 'That note is not a base');
    }
    return found;
  }

  /**
   * Guided New Base's steps for a source (PEN-274): the folders and tags to choose from, and the
   * source's notes, properties, lanes, picture and name, worked out as the Mac's dialog does.
   */
  guide(source: GuidedSource, choice?: GuidedChoice) {
    const folders = readWorkspace(this.workspace).folders;
    const paths = folders
      .map((folder) => folderPath(folders, folder.id))
      .filter((path): path is string => !!path);
    return guidedFacts(this.liveFiles(), paths, this.schema(), source, choice);
  }

  /** Every live note as a base's file. */
  private liveFiles(): BaseFile[] {
    return this.files(null).files;
  }

  /** The notes as a base's files, and the base's own file (`this`). */
  files(info: NoteInfo | null, thisId?: string): { files: BaseFile[]; self: BaseFile | null } {
    const folders = readWorkspace(this.workspace).folders;
    const encoder = new TextEncoder();
    const asNote = (note: NoteInfo, path?: string | null): BaseNote => ({
      id: note.id,
      ...(note.key ? { key: note.key } : {}),
      title: note.title,
      kind: note.kind,
      folderPath: (note.folderId && folderPath(folders, note.folderId)) || '',
      path: path ?? storedNotePath(this.workspace, note.id),
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      size: encoder.encode(note.text).byteLength,
      tags: note.tags,
      links: note.links,
      properties: note.properties,
      propertyTypes: note.propertyTypes,
      ...(note.picture ? { picture: note.picture } : {}),
    });
    const files = baseFilesOf(this.host.notes.live().map((note) => asNote(note)));
    if (info === null) return { files, self: null };
    let self = thisId ? files.find((file) => file.id === thisId) : undefined;
    if (!self) {
      // The base's own file, as Obsidian's `this` is in the main area.
      const own = asNote(info);
      const folder = own.folderPath ? `${own.folderPath}/` : '';
      const path =
        storedNotePath(this.workspace, info.id) ?? `${folder}${info.title || 'Untitled'}.base`;
      self = baseFilesOf([{ ...own, kind: 'note', path }])[0];
    }
    return { files, self: self ?? null };
  }

  /** Runs one view (by id or name; the first when none is given). */
  private run(
    id: string,
    view: string | undefined,
    thisId?: string,
  ): {
    base: BaseDefinition;
    info: NoteInfo;
    files: BaseFile[];
    result: QueryResult;
    schema: PropertySchema;
  } {
    const { doc, info } = this.base(id);
    const base = readBase(doc);
    if (view !== undefined && !findView(base, view)) {
      throw new LocalError(404, 'view_not_found', 'The base has no view by that name', {
        views: base.views.map((each) => each.name),
      });
    }
    const schema = this.schema();
    const { files, self } = this.files(info, thisId);
    const result = queryBase({
      base,
      ...(view !== undefined ? { view: findView(base, view)!.id } : {}),
      files,
      this: self,
      now: this.host.clock(),
      options: this.optionOrder(schema),
    });
    if (!result) throw new LocalError(422, 'no_views', 'The base has no views');
    return { base, info, files, result, schema };
  }

  /**
   * A base in a note (PEN-375): what `![[Name.base#View]]` or a ```base block shows in the note
   * `thisId`, as the Mac's and the web's editor work it out. Android's editor page asks for it
   * through the app. `layouts` are the plugin layouts that are on there, with their options.
   */
  /**
   * A plugin's layout of a view (PEN-376), for the phone's base screen: the view's rows with the
   * properties its [options] name, as the Mac's page hands its plugin frame.
   */
  layout(input: {
    readonly id: string;
    readonly view?: string;
    readonly options: readonly { readonly key: string; readonly type: string }[];
  }): LayoutState {
    const { doc, info } = this.base(input.id);
    const base = readBase(doc);
    const view = input.view !== undefined ? findView(base, input.view) : base.views[0];
    if (!view) {
      throw new LocalError(404, 'view_not_found', 'The base has no view by that name', {
        views: base.views.map((each) => each.name),
      });
    }
    const queried = withColumns(view, optionProperties(view, input.options));
    const schema = this.schema();
    const { files, self } = this.files(info);
    const result = queryBase({
      base: withView(base, queried),
      view: view.id,
      files,
      this: self,
      now: this.host.clock(),
      options: this.optionOrder(schema),
    });
    if (!result) throw new LocalError(422, 'no_views', 'The base has no views');
    return layoutState(
      queryJson(result),
      view,
      (id) => this.host.notes.cached(id)?.title || 'Untitled',
      { id: info.id, title: info.title },
      { embedded: false, readOnly: false },
    );
  }

  embed(input: {
    readonly target?: string;
    readonly yaml?: string;
    readonly view?: string | null;
    readonly thisId?: string | null;
    readonly layouts?: Readonly<
      Record<string, readonly { readonly key: string; readonly type: string }[]>
    >;
  }): BaseEmbed {
    let base: BaseDefinition;
    let baseId: string | null = null;
    let title = 'Base';
    if (typeof input.target === 'string') {
      const folders = readWorkspace(this.workspace).folders;
      const bases = this.host.notes
        .live({ bases: true })
        .filter((info) => info.kind === 'base')
        .map((info) => ({
          id: info.id,
          title: info.title,
          folder: (info.folderId && folderPath(folders, info.folderId)) || '',
        }));
      const found = findEmbeddedBase(input.target, bases);
      if (!found) return { kind: 'missing', target: input.target };
      base = readBase(this.base(found.id).doc);
      baseId = found.id;
      title = found.title;
    } else {
      const parsed = embeddedDefinition(input.yaml ?? '');
      if (!parsed.base) return { kind: 'invalid', problems: parsed.problems };
      base = parsed.base;
    }
    const schema = this.schema();
    const { files } = this.files(null);
    const self = input.thisId ? (files.find((file) => file.id === input.thisId) ?? null) : null;
    const layouts = new Map(
      Object.entries(input.layouts ?? {}).map(([type, options]) => [type, { options }] as const),
    );
    return baseEmbed({
      base,
      baseId,
      title,
      view: input.view ?? null,
      files,
      self,
      schema,
      options: this.optionOrder(schema),
      titleOf: (id) => this.host.notes.cached(id)?.title || 'Untitled',
      now: this.host.clock(),
      layouts,
    });
  }

  /** One view's rows, groups and summaries, paged (agents' `query_base`, PEN-268); each row titled. */
  query(input: {
    readonly id: string;
    readonly view?: string;
    readonly offset?: number;
    readonly limit?: number;
    readonly thisId?: string;
  }): QueryJson & { readonly base: { readonly id: string; readonly title: string } } {
    const { info, result } = this.run(input.id, input.view, input.thisId);
    const json = queryJson(result, pageOf(input));
    const rows = json.rows.map((row) => ({
      ...row,
      title: this.host.notes.cached(row.id)?.title ?? '',
    }));
    return { base: { id: info.id, title: info.title }, ...json, rows };
  }

  /** A base as agents see it: its title, its folder, and its views by name and layout. */
  private summary(info: NoteInfo, base: BaseDefinition) {
    const folders = readWorkspace(this.workspace).folders;
    return {
      id: info.id,
      title: info.title,
      folderId: info.folderId,
      folder: (info.folderId && folderPath(folders, info.folderId)) || null,
      views: base.views.map((view) => ({ name: view.name, type: view.type })),
      updatedAt: info.updatedAt,
    };
  }

  /** The notebook's bases not in Trash (in `folderId` alone when given; null: the top level), by title (`list_bases`). */
  list(input: { readonly folderId?: string | null } = {}) {
    return this.host.notes
      .live({ bases: true })
      .filter((info) => info.kind === 'base')
      .filter((info) => input.folderId === undefined || info.folderId === input.folderId)
      .map((info) => this.summary(info, readBase(this.base(info.id).doc)))
      .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  }

  /** A base's title, folder, file and views (what `create_base` and `update_base` answer). */
  about(id: string) {
    const { doc, info } = this.base(id);
    return this.summary(info, readBase(doc));
  }

  /** A base's whole definition: as JSON (view ids left out: views go by name), and as its `.base` file's YAML (`read_base`). */
  read(id: string) {
    const { doc, info } = this.base(id);
    const base = readBase(doc);
    return {
      ...this.summary(info, base),
      definition: {
        ...(base.filters !== undefined ? { filters: base.filters } : {}),
        formulas: base.formulas,
        properties: base.properties,
        summaries: base.summaries,
        views: base.views.map((view) => {
          const shown: Record<string, unknown> = { ...view };
          delete shown['id'];
          return shown;
        }),
        ...(base.newNotesIn !== undefined ? { newNotesIn: base.newNotesIn } : {}),
      },
      yaml: baseYaml(base),
    };
  }

  /**
   * Makes a base's definition exactly what `text`, a `.base` file's YAML, says (`create_base`'s
   * and `update_base`'s yaml). A view keeps its id when its name is kept, so the apps stay on it.
   * Refused, unchanged, when the YAML can't be read or two views share a name.
   */
  writeYaml(id: string, text: string): void {
    this.writeYamlTo(this.base(id).doc, text);
  }

  private writeYamlTo(doc: Y.Doc, text: string): void {
    const before = readBase(doc);
    const definition = checkedBaseYaml(text, () => ulid(this.host.clock()));
    const views = definition.views.map((view) => {
      const kept = findView(before, view.name);
      return kept ? { ...view, id: kept.id } : view;
    });
    writeBase(doc, { ...definition, views });
  }

  /** Everything a base's screen draws for one view (PEN-271). */
  screen(input: {
    readonly id: string;
    readonly view?: string;
    readonly offset?: number;
    readonly limit?: number;
  }): BaseScreen {
    const { base, info, files, result, schema } = this.run(input.id, input.view);
    const view = result.view;
    const page = queryJson(result, pageOf(input));
    const onPage = new Set(page.rows.map((row) => row.id));
    const properties = baseProperties(base, files, schema).map((property): ScreenProperty => ({
      ...property,
      kind: propertyConditionKind([property], property.id),
      sourceName: sourceName(property),
      directions: directionWords(property),
    }));
    const titles: Record<string, string> = {};
    for (const row of result.rows) {
      if (onPage.has(row.id)) titles[row.id] = this.host.notes.cached(row.id)?.title ?? '';
    }
    const all = filterTree(base.filters);
    const mine = filterTree(view.filters);
    const snapshot = readWorkspace(this.workspace);
    const folders = snapshot.folders
      .map((folder) => ({ id: folder.id, path: folderPath(snapshot.folders, folder.id) ?? '' }))
      .filter((folder) => folder.path !== '')
      .sort((a, b) => a.path.localeCompare(b.path));
    const place = newNotePlace(snapshot, base, view, info.id);
    let board: Pick<BaseScreen, 'lanes' | 'laneKind'> = {};
    const by = view.groupBy?.property;
    if (view.type === 'kanban' && by) {
      const name = noteProperty(by);
      const entry = name !== null ? schema[name] : undefined;
      const options = entry && isChoiceType(entry.type) ? (entry.options ?? []) : [];
      board = {
        laneKind: laneKind(by),
        lanes: boardLanes(result, view, options).map((lane) => ({
          key: toJson(lane.key),
          label: lane.label,
          count: lane.rows.length,
          rows: lane.rows.filter((row) => onPage.has(row.id)).map((row) => row.id),
        })),
      };
    }
    let pictures: Record<string, ScreenPicture> | undefined;
    const source = pictureSourceOf(view);
    if (view.type === 'cards' && source.kind !== 'none') {
      pictures = {};
      for (const row of result.rows) {
        if (!onPage.has(row.id)) continue;
        const picture = pictureOf(row, source);
        if (picture) pictures[row.id] = picture;
      }
    }
    return {
      base: { id: info.id, title: info.title },
      definition: base,
      ...page,
      properties,
      filters: {
        all,
        view: mine,
        allText: treeExpression(all),
        viewText: treeExpression(mine),
      },
      titles,
      ...board,
      ...(pictures ? { pictures } : {}),
      folders,
      schema,
      summaryNames: [...BUILT_IN_SUMMARIES, ...Object.keys(base.summaries)],
      operators: Object.fromEntries(
        Object.entries(CONDITION_OPS).map(([kind, ops]) => [
          kind,
          ops.map((op) => ({ op, label: CONDITION_OP_NAMES[op], takesValue: opTakesValue(op) })),
        ]),
      ),
      widths: Object.fromEntries(
        page.columns.map((column) => [
          column.id,
          columnWidth(view, column.id, findProperty(properties, column.id)),
        ]),
      ),
      stats: baseStats(
        base,
        view,
        result,
        (id) => findProperty(properties, id)?.label ?? propertyLabel(base, id),
      ),
      newNote: place,
    };
  }

  /** Applies one change to the base (PEN-271, B13); the id of the view it made or changed. */
  change(
    id: string,
    change: BaseChange | { readonly op: 'renameBase'; readonly title: string },
  ): {
    readonly view: string | null;
  } {
    const { doc } = this.base(id);
    if (change.op === 'renameBase') {
      setTitle(doc, change.title.replace(/[\r\n]+/g, ' ').trim());
      return { view: null };
    }
    return { view: this.applyTo(doc, change) };
  }

  /**
   * Several changes to a base at once (`update_base`): a whole `.base` YAML, then changes in
   * order, then a title. All or none: they are tried on a copy of the base first, so one that is
   * refused leaves the base as it was.
   */
  update(
    id: string,
    input: {
      readonly yaml?: string;
      readonly changes?: readonly BaseChange[];
      readonly title?: string;
    },
  ): void {
    const { doc } = this.base(id);
    const trial = new Y.Doc();
    Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc));
    const apply = (target: Y.Doc) => {
      if (input.yaml !== undefined) this.writeYamlTo(target, input.yaml);
      for (const change of input.changes ?? []) this.applyTo(target, change);
      if (input.title !== undefined) setTitle(target, input.title.replace(/[\r\n]+/g, ' ').trim());
    };
    apply(trial);
    apply(doc);
  }

  /** One change applied to a base's document, its refusal as a `LocalError`. */
  private applyTo(doc: Y.Doc, change: BaseChange): string | null {
    try {
      return applyBaseChange(doc, change, this.schema());
    } catch (error) {
      if (error instanceof BaseChangeError) {
        throw new LocalError(
          error.code === 'view_not_found' ? 404 : 422,
          error.code,
          error.message,
        );
      }
      throw error;
    }
  }

  /** Add Formula…'s check as you type: what's wrong, or what it gives on the first row. */
  checkFormula(input: {
    readonly id: string;
    readonly view?: string;
    readonly name: string;
    readonly expression: string;
  }): { readonly ok: boolean; readonly message: string } {
    const { base, result } = this.run(input.id, input.view);
    return formulaCheck(base, input.name, input.expression, result.rows[0]?.file ?? null);
  }

  /** A view's rows as a Markdown table (Copy as Table) or CSV (Share CSV…). */
  export(input: {
    readonly id: string;
    readonly view?: string;
    readonly format: 'markdown' | 'csv';
    /** Only these rows (`penmoss base query`'s page); every row without them. */
    readonly offset?: number;
    readonly limit?: number;
  }): {
    readonly text: string;
  } {
    const { result: all } = this.run(input.id, input.view);
    const from = Math.max(0, input.offset ?? 0);
    const result =
      input.offset === undefined && input.limit === undefined
        ? all
        : { ...all, rows: all.rows.slice(from, from + (input.limit ?? all.rows.length)) };
    const titleOf = (noteId: string) => this.host.notes.cached(noteId)?.title || 'Untitled';
    return { text: input.format === 'csv' ? csvOf(result, titleOf) : tableText(result, titleOf) };
  }

  /**
   * New Note in a view, or in a Board's lane (`lane`: its key): with every property the filters
   * pin and the lane's value, in New Notes Go In's folder or the lane's. Its id and where it went.
   */
  newNote(input: { readonly id: string; readonly view?: string; readonly lane?: PropertyValue }): {
    readonly id: string;
    readonly folderId: string | null;
    readonly name: string;
  } {
    const { doc, info } = this.base(input.id);
    const base = readBase(doc);
    const view = input.view !== undefined ? findView(base, input.view) : base.views[0];
    const snapshot = readWorkspace(this.workspace);
    const by = view?.groupBy?.property;
    let extra: Record<string, PropertyValue> = {};
    let place = newNotePlace(snapshot, base, view, info.id);
    if (input.lane !== undefined && by) {
      const kind = laneKind(by);
      if (kind === 'folder') {
        const path = typeof input.lane === 'string' ? input.lane : '';
        const folderId = path === '' ? null : folderByPath(snapshot, path);
        if (folderId === undefined) throw new LocalError(422, 'folder_not_found', 'No such folder');
        place = {
          folderId,
          name: path === '' ? 'the top level' : path.split('/').at(-1)!,
          automatic: false,
        };
      } else if (kind === 'property') {
        const value = laneValue(input.lane as Value);
        if (value !== null) extra = { [noteProperty(by)!]: value };
      }
    }
    const properties = newNoteProperties(base, view, extra);
    this.addOptions(properties);
    const id = this.host.writes.create({
      title: '',
      folderId: place.folderId,
      properties,
    }).reply.id;
    return { id, folderId: place.folderId, name: place.name };
  }

  /** A Board's card moved to a lane (`lane`: its key): the property set or removed, or the note moved. */
  moveCard(input: {
    readonly id: string;
    readonly view?: string;
    readonly note: string;
    readonly lane: PropertyValue;
  }): { readonly moved: boolean } {
    const { doc } = this.base(input.id);
    const base = readBase(doc);
    const view = input.view !== undefined ? findView(base, input.view) : base.views[0];
    const by = view?.groupBy?.property;
    if (!by) return { moved: false };
    const kind = laneKind(by);
    if (kind === 'folder') {
      const path = typeof input.lane === 'string' ? input.lane : '';
      const folderId = path === '' ? null : folderByPath(readWorkspace(this.workspace), path);
      if (folderId === undefined) throw new LocalError(422, 'folder_not_found', 'No such folder');
      this.host.writes.move(input.note, folderId);
      return { moved: true };
    }
    if (kind !== 'property') return { moved: false };
    const name = noteProperty(by)!;
    // A Select's new value becomes one of its options as the edit sets it.
    this.host.writes.edit(
      input.note,
      { op: 'properties', properties: { [name]: laneValue(input.lane as Value) } },
      null,
    );
    return { moved: true };
  }

  /** A row's cell set (null clears it); a Select's new value becomes one of its options. */
  setCell(input: {
    readonly note: string;
    readonly name: string;
    readonly value: PropertyValue | null;
  }) {
    this.host.writes.edit(
      input.note,
      { op: 'properties', properties: { [input.name]: input.value } },
      null,
    );
    return { id: input.note };
  }

  /**
   * New Base (PEN-27, B2): a base with one Table in `folderId` (null: the top level), filtered to
   * that folder's notes, as the Mac's New Base makes it; or, with `guided`, the base Guided New
   * Base's steps chose (PEN-274). Returns its id.
   */
  createBase(input: {
    readonly folderId: string | null;
    readonly title?: string;
    readonly yaml?: string;
    readonly guided?: GuidedChoice;
  }): string {
    const folderId = input.folderId;
    const path =
      folderId === null ? null : folderPath(readWorkspace(this.workspace).folders, folderId);
    if (folderId !== null && path === null) {
      throw new LocalError(422, 'folder_not_found', 'No such folder');
    }
    const base = input.guided
      ? guidedBase(input.guided, ulid(this.host.clock()))
      : emptyBase(ulid(this.host.clock()), path ? folderFilter(path) : undefined);
    const title = input.title?.replace(/[\r\n]+/g, ' ').trim() ?? '';
    // A file that can't be a base is refused before anything is made.
    if (input.yaml !== undefined) checkedBaseYaml(input.yaml, () => '');
    const id = this.host.notes.op(() =>
      this.host.notes.ops.createNote({ title, folderId, kind: 'base', base }),
    );
    if (input.yaml !== undefined) this.writeYaml(id, input.yaml);
    return id;
  }

  private addOptions(properties: Readonly<Record<string, PropertyValue>>) {
    for (const [name, value] of Object.entries(properties)) {
      addPropertyOptions(this.workspace, name, optionValuesOf(value));
    }
  }
}

const pageOf = (input: { readonly offset?: number; readonly limit?: number }) => ({
  ...(input.offset !== undefined ? { offset: input.offset } : {}),
  ...(input.limit !== undefined ? { limit: input.limit } : {}),
});

/**
 * A `.base` file's YAML read for `create_base` and `update_base`: refused (`invalid_base`) when
 * it can't be read, has no view, or two views share a name, which views go by.
 */
function checkedBaseYaml(text: string, newId: () => string): BaseDefinition {
  const { definition, problems } = parseBaseYaml(text, newId);
  if (problems.length > 0) {
    throw new LocalError(422, 'invalid_base', `Can’t read this base: ${problems[0]}`, { problems });
  }
  if (definition.views.length === 0) {
    throw new LocalError(422, 'invalid_base', 'A base needs at least one view');
  }
  const names = new Set<string>();
  for (const view of definition.views) {
    const name = view.name.trim().toLowerCase();
    if (names.has(name)) {
      throw new LocalError(422, 'invalid_base', `Two views are named “${view.name}”`);
    }
    names.add(name);
  }
  return definition;
}
