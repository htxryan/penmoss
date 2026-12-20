export {
  BADGE_PRESETS,
  FIRST_BADGE_ICON,
  badgeIconInLucide,
  badgeOfSource,
  defaultBadge,
  glyphInk,
  setNotebookBadge,
  useNotebookBadge,
  type BadgeGlyph,
  type BadgeGlyphKind,
} from './badge';
export { copySettings } from './copy-settings';
export type { GitSyncStatus } from './engine-host';
export { forgetGitStores } from './forget';
export {
  onGitControl,
  takeGitControl,
  useGitNotebookCommands,
  type GitControl,
} from './git-commands';
export { GIT_STATUS_CHANNEL, type GitSource } from './git-source';
export {
  SourceContext,
  SourcesContext,
  useAllSources,
  useAppSettings,
  useAppWorkspace,
  useGitInfo,
  useGitStatus,
  useNoteSource,
  useShownGitStatus,
  useSource,
  useSourcesRegistry,
  useSourcesState,
} from './hooks';
export {
  EXTENSION_WORDS,
  RELAY_WORDS,
  alreadyHereLead,
  hostWords,
  setHostWords,
} from './host-words';
export { useListed } from './listed';
export { useEveryOpenNoteList } from './lists';
export { freeName, nameClash, useNotebookRename, useOtherNotebookNames } from './notebook-names';
export { Sources, isOpen, type OpenSourcesState, type SourcesState } from './registry';
export { setSettingsInStep, useSettingsInStepChoice } from './settings-in-step';
export { noteOfShortRef } from './short-ref';
export { JournalScope } from './JournalScope';
export { NameClash } from './NameClash';
export { NoteSourceScope, NoteSourceScopeOr } from './NoteSourceScope';
export { BadgeView, NotebookBadge } from './NotebookBadge';
export { NotebooksSection } from './NotebooksSection';
export { SourceSection } from './SourceSection';
export { SourcesSyncEffects } from './SourcesSyncEffects';
export { SourceScope, SourceScopeOr, SourcesProvider } from './context';
