/**
 * Structured CRDT storage for Pages (PEN-342 T1, D-PD1): Key-Value entries and field-level
 * Collection records stored in flat top-level Yjs 14 roots (`page-data:kv`, `page-data:shared`,
 * `page-data:records`) so offline edits on Mac, Android, Web/Relay and MCP merge cleanly without
 * nested-container races or JSON corruption.
 *
 * Deterministically serialized as `penmoss-data.json` (`$schema: "penmoss-page-data/v1"`) for Git
 * rendering, History diffs/restore, and Mac `Open In` folder sync. Transparently reads and
 * migrates legacy plain-text `files['penmoss-data.json']` on first CRDT write.
 */
export { applyPageDataBatch, clearPageData, importPageDataJson } from './batch';
export { deletePageKv, getPageKv, hasPageKv, listPageKvKeys, setPageKv } from './kv';
export { pageDataStats } from './quota';
export {
  addPageRecord,
  deletePageRecord,
  getPageRecord,
  listPageCollections,
  listPageRecords,
  updatePageRecord,
} from './records';
export {
  collectionToCsv,
  copyPageData,
  diffPageData,
  readPageData,
  restorePageData,
  serializePageData,
} from './snapshot';
export {
  deepEqual,
  hasCrdtPageData,
  hasPageData,
  LEGACY_DEFAULT_KEY,
  PAGE_DATA_FILE,
  PAGE_DATA_SCHEMA,
  PageDataError,
  type PageCollectionQuery,
  type PageDataChangeSummary,
  type PageDataSnapshot,
  type PageDataStats,
} from './types';
