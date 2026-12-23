/**
 * Single source of truth for every notebook RPC operation the Android engine page answers
 * (PEN-413, amends A1753).
 *
 * - TypeScript handler dispatch (`dispatch.ts`) requires a `Record<NotebookOp, OpHandler>` so
 *   every operation declared here MUST have an implementation and no unknown op can slip in.
 * - `test/notebook-ops-kotlin.test.ts` generates `NotebookOps.kt` from `NOTEBOOK_OPS`, so
 *   Kotlin's `GitNotebookApi` and this page cannot drift on operation names.
 */
type OpDomain =
  | 'sync'
  | 'notes'
  | 'folders'
  | 'bases'
  | 'plugins'
  | 'taxonomy'
  | 'ai'
  | 'history'
  | 'capture'
  | 'workspace';

export interface OpSpec {
  readonly domain: OpDomain;
  readonly ownerAsk?: 'purge' | 'restore';
  readonly hasBytes?: boolean;
  readonly returnsBytes?: boolean;
}

export const NOTEBOOK_OPS = {
  // sync (3)
  tree: { domain: 'sync' },
  changes: { domain: 'sync' },
  batch: { domain: 'sync' },

  // notes (14)
  moveNote: { domain: 'notes' },
  duplicateNote: { domain: 'notes' },
  mergeNotes: { domain: 'notes' },
  randomNote: { domain: 'notes' },
  setNoteKey: { domain: 'notes' },
  backlinks: { domain: 'notes' },
  templates: { domain: 'notes' },
  templateContent: { domain: 'notes' },
  trash: { domain: 'notes' },
  folderTrash: { domain: 'notes' },
  trashNote: { domain: 'notes' },
  restoreNote: { domain: 'notes' },
  restoreFolder: { domain: 'notes' },
  purgeNote: { domain: 'notes', ownerAsk: 'purge' },

  // folders (7)
  createFolder: { domain: 'folders' },
  patchFolder: { domain: 'folders' },
  deleteFolder: { domain: 'folders' },
  mergeFolder: { domain: 'folders' },
  setRootSortMode: { domain: 'folders' },
  setFolderKeys: { domain: 'folders' },
  migrateFolderKeys: { domain: 'folders' },

  // bases (14)
  createBase: { domain: 'bases' },
  guideNewBase: { domain: 'bases' },
  queryBase: { domain: 'bases' },
  baseScreen: { domain: 'bases' },
  baseEmbed: { domain: 'bases' },
  baseLayout: { domain: 'bases' },
  changeBase: { domain: 'bases' },
  baseThreads: { domain: 'bases' },
  changeBaseComments: { domain: 'bases' },
  checkBaseFormula: { domain: 'bases' },
  exportBase: { domain: 'bases' },
  newNoteInBase: { domain: 'bases' },
  moveBaseCard: { domain: 'bases' },
  setBaseCell: { domain: 'bases' },

  // plugins (11)
  createItem: { domain: 'plugins' },
  renameItem: { domain: 'plugins' },
  plugins: { domain: 'plugins' },
  pluginPreview: { domain: 'plugins', hasBytes: true },
  installPlugin: { domain: 'plugins', hasBytes: true },
  pluginBundle: { domain: 'plugins' },
  pluginSources: { domain: 'plugins' },
  pluginFoldersToCopy: { domain: 'plugins' },
  putPluginFolder: { domain: 'plugins' },
  removePlugin: { domain: 'plugins' },
  pageData: { domain: 'plugins' },

  // taxonomy (15)
  propertyNames: { domain: 'taxonomy' },
  propertySchema: { domain: 'taxonomy' },
  setPropertySchema: { domain: 'taxonomy' },
  listProperties: { domain: 'taxonomy' },
  propertyNotes: { domain: 'taxonomy' },
  renameProperty: { domain: 'taxonomy' },
  deleteProperty: { domain: 'taxonomy' },
  undoPropertyChange: { domain: 'taxonomy' },
  addPropertyOptions: { domain: 'taxonomy' },
  tags: { domain: 'taxonomy' },
  renameTag: { domain: 'taxonomy' },
  changeTags: { domain: 'taxonomy' },
  undoTagChange: { domain: 'taxonomy' },
  setTagDescription: { domain: 'taxonomy' },
  tagNotes: { domain: 'taxonomy' },

  // ai (8)
  aiSetting: { domain: 'ai' },
  setAiSetting: { domain: 'ai' },
  aiNote: { domain: 'ai' },
  describeNow: { domain: 'ai' },
  describeAll: { domain: 'ai' },
  describeTag: { domain: 'ai' },
  tagsToDescribe: { domain: 'ai' },
  describeAllTags: { domain: 'ai' },

  // history (8)
  history: { domain: 'history' },
  versionSummaries: { domain: 'history' },
  versionDetail: { domain: 'history' },
  restoreVersion: { domain: 'history', ownerAsk: 'restore' },
  revertVersion: { domain: 'history', ownerAsk: 'restore' },
  saveVersion: { domain: 'history' },
  agentActivity: { domain: 'history' },
  undoAgentActivity: { domain: 'history' },

  // capture (8)
  capture: { domain: 'capture' },
  clipRead: { domain: 'capture', hasBytes: true },
  clipCompose: { domain: 'capture' },
  sampleNotes: { domain: 'capture' },
  dailyNote: { domain: 'capture' },
  putAttachment: { domain: 'capture', hasBytes: true },
  attachmentSize: { domain: 'capture' },
  attachment: { domain: 'capture', returnsBytes: true },

  // workspace (13)
  searchNotes: { domain: 'workspace' },
  graphExtras: { domain: 'workspace' },
  graphMatches: { domain: 'workspace' },
  listTasks: { domain: 'workspace' },
  toggleTask: { domain: 'workspace' },
  setTaskDue: { domain: 'workspace' },
  transferBundle: { domain: 'workspace' },
  transferTake: { domain: 'workspace' },
  transferRemove: { domain: 'workspace' },
  putSettings: { domain: 'workspace' },
  deviceSettings: { domain: 'workspace' },
  changeDeviceSettings: { domain: 'workspace' },
  agentSessions: { domain: 'workspace' },
} as const satisfies Record<string, OpSpec>;

export type NotebookOp = keyof typeof NOTEBOOK_OPS;
