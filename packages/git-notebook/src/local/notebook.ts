/**
 * A git notebook's notes API, on this device (T50 G2, #150; A830): what the CLI, the local MCP
 * server, Android's local notes server and the relay run, in the shapes, codes and statuses they
 * read. Every answer comes from the local engine: nothing here reaches the network; the next
 * sync carries every change.
 *
 * `LocalNotebook` is a thin facade delegating to its focused parts over the shared `NoteCatalog`
 * (`catalog.ts`) and `LocalNoteWrites` (`note-writes.ts`).
 */
import type { TagPromptNote } from '@penmoss/core/ai-description';
import type { GuidedChoice, GuidedSource, QueryJson } from '@penmoss/core/bases';
import { ulid } from '@penmoss/core/ids';
import type { ObsidianPlan, Vault } from '@penmoss/core/obsidian';
import type { MeaningNote } from '@penmoss/core/search';
import type { DescribedTag } from '@penmoss/core/tags';
import type { SortMode } from '@penmoss/core/workspace';
import type { BaseChange } from '@penmoss/model/base-edit';
import type { CommentChange, StatusFilter } from '@penmoss/model/comment-delivery';
import type { EditOp } from '@penmoss/model/edit-engine';
import type { MergePlace } from '@penmoss/model/note-composer';
import type { TagChange } from '@penmoss/model/tags';
import type { ActivityEntry } from '../agent-activity';
import type { GitNotebookEngine } from '../engine';
import type { GitHistory, GitVersion } from '../history';
import type { NotebookOps } from '../ops';
import type { AgentSession } from '../sessions';
import { LocalAttachments } from './attachments';
import { LocalBases, type BaseScreen } from './bases';
import { LocalBlocks, type NoteBlock } from './blocks';
import { NoteCatalog, type NoteInfo } from './catalog';
import { LocalComments } from './comments';
import { LocalFolders, type FolderPatch, type LocalFolder } from './folders';
import { LocalItems } from './items';
import { LocalNoteReader, type LocalNoteContent } from './note-content';
import { LocalNoteWrites, type CreateNoteInput, type LocalEditReply } from './note-writes';
import { LocalPropertyChanges, type PropertyRenamed } from './property-changes';
import { LocalPropertySchema } from './property-schema';
import {
  LocalSearch,
  type WarmOptions,
  type LocalMeaning,
  type LocalSearchAnswer,
  type LocalSearchInput,
} from './search';
import { LocalSettings } from './settings';
import { LocalTags } from './tags';
import { LocalTasks } from './tasks';
import { LocalTemplates } from './templates';
import {
  LocalTransfer,
  type TakenBundle,
  type TransferBundle,
  type TransferItems,
} from './transfer';
import { LocalVersions, type ServedTo } from './versions';

export { LocalError, type NoteInfo } from './catalog';
export type { FolderPatch, LocalFolder } from './folders';
export type { LocalNoteContent } from './note-content';
export type { LocalEditReply } from './note-writes';
export {
  coverageNotice,
  type LocalMeaning,
  type LocalSearchAnswer,
  type LocalSearchInput,
} from './search';
export { propertiesOp } from './tool-args';
export type { ServedTo } from './versions';

export class LocalNotebook {
  private readonly notes: NoteCatalog;
  private readonly reader: LocalNoteReader;
  private readonly writes: LocalNoteWrites;
  private readonly items: LocalItems;
  private readonly templater: LocalTemplates;
  private readonly propSchema: LocalPropertySchema;
  private readonly tasker: LocalTasks;
  private readonly searcher: LocalSearch;
  private readonly tagger: LocalTags;
  private readonly properties: LocalPropertyChanges;
  private readonly folderer: LocalFolders;
  private readonly versioner: LocalVersions;
  private readonly comments: LocalComments;
  private readonly transfer: LocalTransfer;
  private readonly settingsOf: LocalSettings;
  private readonly files: LocalAttachments;
  private readonly blocks: LocalBlocks;
  private readonly bases: LocalBases;

  constructor(
    readonly ops: NotebookOps,
    clock: () => number = Date.now,
    commitNow?: () => Promise<void>,
    served: ServedTo = {},
  ) {
    this.notes = new NoteCatalog(ops);
    this.reader = new LocalNoteReader(this.notes, (id) => this.engine.replica.state.dirty[id] ?? 0);
    this.writes = new LocalNoteWrites(this.notes, ops, this.reader, clock);
    this.items = new LocalItems(this.notes, ops, clock);
    this.settingsOf = new LocalSettings(ops);
    this.templater = new LocalTemplates(this.notes, ops, this.settingsOf, this.writes, clock);
    this.propSchema = new LocalPropertySchema(this.notes, ops);
    this.tasker = new LocalTasks(this.notes);
    this.searcher = new LocalSearch(this.notes);
    this.tagger = new LocalTags(this.notes, this.writes);
    this.properties = new LocalPropertyChanges(this.notes);
    this.folderer = new LocalFolders(this.notes, clock);
    this.versioner = new LocalVersions(this.notes, clock, commitNow, served);
    this.comments = new LocalComments(this.notes, clock);
    this.files = new LocalAttachments(this.notes, ops, this.writes);
    this.blocks = new LocalBlocks(this.notes, ops, this.writes, this.files);
    this.bases = new LocalBases({ notes: this.notes, writes: this.writes, clock });
    this.transfer = new LocalTransfer(
      this.notes,
      ops,
      (path) => this.files.attachmentAt(path),
      clock,
      () => ulid(clock()),
    );
  }

  get engine(): GitNotebookEngine {
    return this.ops.engine;
  }

  get notebookId(): string | null {
    return this.notes.notebookId;
  }

  get writerId(): string | null {
    return this.comments.writerId;
  }

  attributed<T>(session: AgentSession, edit: () => T | Promise<T>): Promise<T> {
    return this.notes.attributed(session, edit);
  }

  // --- catalog & references ---

  describe(id: string, folderId?: string | null): Readonly<NoteInfo> | null {
    return this.notes.describe(id, folderId);
  }

  notesByKey(key: string) {
    return this.notes.notesByKey(key);
  }

  noteIdOf(ref: string): string {
    return this.notes.noteIdOf(ref);
  }

  versionOf(id: string): number {
    return this.notes.version(id);
  }

  noteNamedBy(query: string): string | null {
    return this.notes.noteNamedBy(query);
  }

  noteSummary(id: string) {
    return this.notes.noteSummary(id);
  }

  holdsNote(id: string): boolean {
    return this.notes.holdsNote(id);
  }

  holdsFolder(id: string): boolean {
    return this.notes.holdsFolder(id);
  }

  refNamer(): (id: string) => string {
    return this.notes.refNamer();
  }

  // --- reading & writing notes ---

  listNotes(input: Parameters<LocalNoteReader['listNotes']>[0]) {
    return this.reader.listNotes(input);
  }

  content(id: string): LocalNoteContent {
    return this.reader.content(id);
  }

  view(id: string, options: Parameters<LocalNoteReader['view']>[1]) {
    return this.reader.view(id, options);
  }

  create(
    input: CreateNoteInput,
    key: string | null = null,
    ttlMs: number | null = null,
  ): { status: 200 | 201; reply: LocalEditReply } {
    return this.writes.create(input, key, ttlMs);
  }

  setNoteKey(id: string, input: Parameters<LocalNoteWrites['setNoteKey']>[1]) {
    return this.writes.setNoteKey(id, input);
  }

  keyConflicts() {
    return this.writes.keyConflicts();
  }

  setFolderKeys(folderId: string, config: Parameters<LocalNoteWrites['setFolderKeys']>[1]) {
    return this.writes.setFolderKeys(folderId, config);
  }

  migrateFolderKeys(
    folderId: string,
    options: Parameters<LocalNoteWrites['migrateFolderKeys']>[1] = {},
  ) {
    return this.writes.migrateFolderKeys(folderId, options);
  }

  edit(id: string, op: EditOp, baseVersion: number | null): LocalEditReply {
    return this.writes.edit(id, op, baseVersion);
  }

  move(id: string, folderId: string | null) {
    return this.writes.move(id, folderId);
  }
  moveNote(id: string, options: Parameters<LocalNoteWrites['moveNote']>[1]) {
    return this.writes.moveNote(id, options);
  }
  trash(id: string) {
    return this.writes.trash(id);
  }
  restore(id: string, folderId?: string | null) {
    return this.writes.restore(id, folderId);
  }
  listTrash() {
    return this.writes.listTrash();
  }
  purge(id: string) {
    return this.writes.purge(id);
  }
  daily(input: Parameters<LocalNoteWrites['daily']>[0]) {
    return this.writes.daily(input);
  }
  mergeNotes(fromId: string, intoId: string, place: MergePlace = 'end') {
    return this.writes.mergeNotes(fromId, intoId, place);
  }

  // --- templates & random note ---

  templates() {
    return this.templater.templates();
  }

  templateContent(id: string) {
    return this.templater.templateContent(id);
  }

  templateQuestions(id: string) {
    return this.templater.templateQuestions(id);
  }

  createFromTemplate(
    template: string,
    input: CreateNoteInput,
    key: string | null = null,
    ttlMs: number | null = null,
    answers: Readonly<Record<string, string>> = {},
  ) {
    return this.templater.createFromTemplate(template, input, key, ttlMs, answers);
  }

  randomNote(
    input: Parameters<LocalTemplates['randomNote']>[0],
    random: () => number = Math.random,
  ) {
    return this.templater.randomNote(input, random);
  }

  // --- attachments, transfers & Obsidian import ---

  attachmentAt(path: string): Promise<Uint8Array | null> {
    return this.files.attachmentAt(path);
  }
  readAttachment(id: string, path: string) {
    return this.files.readAttachment(id, path);
  }
  attach(input: Parameters<LocalAttachments['attach']>[0]) {
    return this.files.attach(input);
  }
  keepAttachment(sha256: string, bytes: Uint8Array, ext: string, noteId?: string) {
    return this.files.keepAttachment(sha256, bytes, ext, noteId);
  }
  attachmentBySha(sha256: string): Promise<Uint8Array | null> {
    return this.files.attachmentBySha(sha256);
  }

  duplicateNote(id: string) {
    return this.transfer.duplicate(id);
  }

  transferBundle(items: TransferItems): Promise<TransferBundle> {
    return this.transfer.bundle(items);
  }

  takeBundle(
    bundle: TransferBundle,
    folderId: string | null,
    options: { readonly tags?: boolean; readonly moved?: boolean } = {},
  ): Promise<TakenBundle> {
    return this.transfer.take(bundle, folderId, options);
  }

  importObsidian(
    vault: Vault,
    options: { readonly progress?: (done: number, total: number) => void } = {},
  ): Promise<{ readonly plan: ObsidianPlan; readonly taken: TakenBundle }> {
    return this.transfer.importObsidian(vault, options);
  }

  removeTransferred(items: TransferItems) {
    return this.transfer.remove(items);
  }

  async copyItems(
    items: TransferItems,
    folderId: string | null,
    options: { readonly tags?: boolean } = {},
  ): Promise<TakenBundle & { bundle: TransferBundle }> {
    const bundle = await this.transfer.bundle(items);
    return { ...(await this.transfer.take(bundle, folderId, options)), bundle };
  }

  // --- search, tags, properties & links ---

  useMeaning(meaning: LocalMeaning | null): void {
    this.searcher.useMeaning(meaning);
  }

  meaningNotes(): MeaningNote[] {
    return this.searcher.meaningNotes();
  }

  search(input: LocalSearchInput): Promise<LocalSearchAnswer> {
    return this.searcher.search(input);
  }

  /** Gets search ready before it is asked (`LocalSearch.warm`). */
  warmSearch(options: WarmOptions): Promise<boolean> {
    return this.searcher.warm(options);
  }

  backlinks(id: string) {
    return this.searcher.backlinks(id);
  }

  graphExtras() {
    return this.searcher.graphExtras();
  }

  tags() {
    return this.tagger.tags();
  }

  describeTags(wanted?: readonly string[]): { tags: DescribedTag[] } {
    return this.tagger.describeTags(wanted);
  }

  tagPromptNotes(): TagPromptNote[] {
    return this.tagger.promptNotes();
  }

  tagged(tag: string, limit?: number) {
    return this.tagger.tagged(tag, limit);
  }

  renameTag(input: Parameters<LocalTags['renameTag']>[0]) {
    return this.tagger.renameTag(input);
  }

  deleteTag(input: { readonly tag: string }) {
    return this.tagger.deleteTag(input);
  }

  changeTags(changes: readonly TagChange[]) {
    return this.tagger.changeTags(changes);
  }

  tagNotes(ids: readonly string[], tag: string, add: boolean) {
    return this.tagger.tagNotes(ids, tag, add);
  }

  undoTagChange(undo: string) {
    return this.tagger.undoTagChange(undo);
  }
  setTagDescription(tag: string, description: string) {
    return this.tagger.setTagDescription(tag, description);
  }
  propertyNames() {
    return this.propSchema.propertyNames();
  }
  propertySchema() {
    return this.propSchema.propertySchema();
  }
  setPropertySchema(input: Parameters<LocalPropertySchema['setPropertySchema']>[0]) {
    return this.propSchema.setPropertySchema(input);
  }
  addPropertyOptions(name: string, values: readonly string[]) {
    return this.propSchema.addPropertyOptions(name, values);
  }
  listProperties() {
    return this.propSchema.listProperties();
  }
  propertyNotes(input: { readonly name: unknown }) {
    return this.propSchema.propertyNotes(input);
  }
  renameProperty(input: { readonly from: unknown; readonly to: unknown }): PropertyRenamed {
    return this.properties.renameProperty(input);
  }
  deleteProperty(input: { readonly name: unknown }) {
    return this.properties.deleteProperty(input);
  }
  undoPropertyChange(undo: string) {
    return this.properties.undoPropertyChange(undo);
  }

  // --- bases ---

  queryBase(
    input: Parameters<LocalBases['query']>[0],
  ): QueryJson & { readonly base: { readonly id: string; readonly title: string } } {
    return this.bases.query(input);
  }

  baseScreen(input: Parameters<LocalBases['screen']>[0]): BaseScreen {
    return this.bases.screen(input);
  }

  baseLayout(input: Parameters<LocalBases['layout']>[0]) {
    return this.bases.layout(input);
  }

  baseEmbed(input: Parameters<LocalBases['embed']>[0]) {
    return this.bases.embed(input);
  }

  changeBase(
    id: string,
    change: BaseChange | { readonly op: 'renameBase'; readonly title: string },
  ) {
    return this.bases.change(id, change);
  }

  checkBaseFormula(input: Parameters<LocalBases['checkFormula']>[0]) {
    return this.bases.checkFormula(input);
  }

  exportBase(input: Parameters<LocalBases['export']>[0]) {
    return this.bases.export(input);
  }

  newNoteInBase(input: Parameters<LocalBases['newNote']>[0]) {
    return this.bases.newNote(input);
  }

  moveBaseCard(input: Parameters<LocalBases['moveCard']>[0]) {
    return this.bases.moveCard(input);
  }

  setBaseCell(input: Parameters<LocalBases['setCell']>[0]) {
    return this.bases.setCell(input);
  }

  createBase(input: Parameters<LocalBases['createBase']>[0]): string {
    return this.bases.createBase(input);
  }

  guideNewBase(source: GuidedSource, choice?: GuidedChoice) {
    return this.bases.guide(source, choice);
  }

  listBases(input: { readonly folderId?: string | null } = {}) {
    return this.bases.list(input);
  }

  aboutBase(id: string) {
    return this.bases.about(id);
  }

  readBaseFile(id: string) {
    return this.bases.read(id);
  }

  updateBase(id: string, input: Parameters<LocalBases['update']>[1]): void {
    this.bases.update(id, input);
  }

  // --- plugin items, page data & blocks ---

  itemKind(id: string): string | null {
    return this.items.itemKind(id);
  }

  createItem(input: Parameters<LocalItems['createItem']>[0]): string {
    return this.items.createItem(input);
  }

  readItem(id: string, kind: string) {
    return this.items.readItem(id, kind);
  }

  itemVersion(id: string, kind: string): number {
    return this.items.itemVersion(id, kind);
  }

  readItemFile(id: string, kind: string, path: string): string {
    return this.items.readItemFile(id, kind, path);
  }

  readItemData(id: string, kind: string) {
    return this.items.readItemData(id, kind);
  }

  writeItemData(
    id: string,
    kind: string,
    mutation: Parameters<LocalItems['writeItemData']>[2],
    baseVersion: number | null = null,
  ) {
    return this.items.writeItemData(id, kind, mutation, baseVersion);
  }

  exportItemCollectionCsv(id: string, kind: string, collection: string): string {
    return this.items.exportItemCollectionCsv(id, kind, collection);
  }

  writeItemFile(
    id: string,
    kind: string,
    path: string,
    text: string,
    baseVersion: number | null = null,
  ) {
    return this.items.writeItemFile(id, kind, path, text, baseVersion);
  }

  writeItemFiles(
    id: string,
    kind: string,
    files: Readonly<Record<string, string | null>>,
    baseVersion: number | null = null,
  ) {
    return this.items.writeItemFiles(id, kind, files, baseVersion);
  }

  editItemFile(
    id: string,
    kind: string,
    path: string,
    edit: Parameters<LocalItems['editItemFile']>[3],
    baseVersion: number | null = null,
  ): number {
    return this.items.editItemFile(id, kind, path, edit, baseVersion);
  }

  deleteItemFile(id: string, kind: string, path: string, baseVersion: number | null = null): void {
    this.items.deleteItemFile(id, kind, path, baseVersion);
  }

  renameItemFile(
    id: string,
    kind: string,
    from: string,
    to: string,
    baseVersion: number | null = null,
  ): void {
    this.items.renameItemFile(id, kind, from, to, baseVersion);
  }

  renameItem(id: string, title: string): void {
    this.items.renameItem(id, title);
  }

  blocksIn(id: string, ext: string): NoteBlock[] {
    return this.blocks.blocksIn(id, ext);
  }

  readBlock(id: string, ext: string, source: string) {
    return this.blocks.readBlock(id, ext, source);
  }

  createBlock(input: Parameters<LocalBlocks['createBlock']>[0]) {
    return this.blocks.createBlock(input);
  }

  updateBlock(input: Parameters<LocalBlocks['updateBlock']>[0]) {
    return this.blocks.updateBlock(input);
  }

  // --- tasks ---

  listTasks(input: Parameters<LocalTasks['listTasks']>[0] = {}) {
    return this.tasker.listTasks(input);
  }

  toggleTask(id: string, input: Parameters<LocalTasks['toggleTask']>[1]) {
    return this.tasker.toggleTask(id, input);
  }

  setTaskDue(id: string, input: Parameters<LocalTasks['setTaskDue']>[1]) {
    return this.tasker.setTaskDue(id, input);
  }

  // --- folders & settings ---

  listFolder(input: Parameters<LocalFolders['listFolder']>[0], limit?: number) {
    return this.folderer.listFolder(input, limit);
  }

  createFolder(input: Parameters<LocalFolders['createFolder']>[0]): {
    status: 200 | 201;
    folder: LocalFolder;
  } {
    return this.folderer.createFolder(input);
  }

  patchFolder(id: string, patch: FolderPatch): LocalFolder {
    return this.folderer.patchFolder(id, patch);
  }

  patchRoot(sortMode: SortMode) {
    return this.folderer.patchRoot(sortMode);
  }

  mergeFolder(sourceId: string, targetId: string) {
    return this.folderer.mergeFolder(sourceId, targetId);
  }

  deleteFolder(id: string, trashNotes: readonly string[] = []) {
    return this.folderer.deleteFolder(id, trashNotes);
  }
  folderTrash() {
    return this.folderer.folderTrash();
  }
  restoreFolder(id: string) {
    return this.folderer.restoreFolder(id);
  }
  settings(): { settings: Record<string, unknown> } {
    return this.settingsOf.settings();
  }
  changeSettings(body: Parameters<LocalSettings['change']>[0]) {
    return this.settingsOf.change(body);
  }
  aiSetting(folderId: string | null = null) {
    return this.settingsOf.aiSetting(folderId);
  }
  setAiSetting(value: unknown, folderId: string | null = null) {
    return this.settingsOf.setAiSetting(value, folderId);
  }

  // --- history & agent activity ---

  versions(id: string, limit?: number, summaries?: boolean): Promise<GitHistory> {
    return this.versioner.versions(id, limit, summaries);
  }

  versionSummaries(id: string, commits: readonly string[]): Promise<Record<string, string>> {
    return this.versioner.summariesOf(id, commits);
  }

  versionDetail(id: string, version: number, commit?: string) {
    return this.versioner.versionDetail(id, version, commit);
  }

  saveVersion(id: string): Promise<{ id: string; version: GitVersion | null; saved: boolean }> {
    return this.versioner.saveVersion(id);
  }

  restoreVersion(id: string, version: number, commit?: string) {
    return this.versioner.restoreVersion(id, version, commit);
  }

  revertVersion(id: string, version: number, commit?: string) {
    return this.versioner.revertVersion(id, version, commit);
  }

  agentActivity(): Promise<{ entries: ActivityEntry[] }> {
    return this.versioner.agentActivity();
  }

  undoAgentActivity(id: number) {
    return this.versioner.undoAgentActivity(id);
  }

  // --- comment threads ---

  noteThreads(id: string, status?: StatusFilter) {
    return this.comments.noteThreads(id, status);
  }
  orderedThreads(id: string) {
    return this.comments.orderedThreads(id);
  }
  allThreads(input: Parameters<LocalComments['allThreads']>[0]) {
    return this.comments.allThreads(input);
  }
  readCommentThread(id: string, threadId: string) {
    return this.comments.readCommentThread(id, threadId);
  }
  changeComments(id: string, change: CommentChange) {
    return this.comments.changeComments(id, change);
  }
}
