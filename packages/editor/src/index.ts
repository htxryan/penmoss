// TipTap extensions, clipboard, slash menu and platform adapters (docs/architecture.md#packages).
export { createCollabEditor, UnsupportedContentError, type CollabEditor } from './collab';
export { noteExtensions } from './extensions';
export type { ImageServices } from './extensions/image';
// PEN-28, PEN-296 T10: plugin blocks (a drawing), a picture linked to its source.
export { type PluginBlockFiles, type PluginBlockServices } from './extensions/plugin-block';
// T51 (A948): the image lightbox, opened from an image's tools or a double click.
export { openLightbox, openLightboxNow } from './lightbox';
export { type FoldState } from './extensions/callout';
// PEN-362: the note's footnotes, for the Footnotes panel.
export { footnoteIndexOf, goToFootnoteAt } from './extensions/footnotes';
// PEN-361: a link into a folded heading opens the fold.
export { revealPosition } from './extensions/fold';
// PEN-364: column widths on this device.
export { storedTableWidths } from './extensions/table-widths';
// PEN-360: Find and Replace in the note, over the editor or the Markdown source.
export { editorFindTarget, sourceFindTarget, type FindTarget } from './find-target';
export { LINK_REFUSED, normaliseHref } from './extensions/bubble-toolbar';
export { hasPendingUpdates, latestUndoStep, selectedTopLevelBlock } from './extensions/block-move';
export {
  availableBlockItems,
  canTurnInto,
  filterBlockItems,
  TURN_INTO_ITEMS,
  turnInto,
  type BlockItem,
} from './extensions/block-items';
export { pastePlainText, type NativeClipboardPayload } from './clipboard';
export {
  // PEN-369: the app's hover preview opens links as the note's own do.
  openWhere,
  type KeyMatch,
  type OpenWhere,
  type LinkServices,
  type NoteCandidate,
  type BaseCandidate,
} from './extensions/wikilink';
export { type FileServices } from './extensions/attachment';
export { renderBlocks } from './extensions/embed';
export { EDITOR_COMMANDS } from './commands';
export { formatBarState, type FormatBarState } from './format-bar';
export {
  closeSymbolPicker,
  openSymbolPicker,
  symbolPickerOpen,
  toggleSymbolIn,
  type SymbolSource,
} from './extensions/line-symbols';
// PEN-434: a task's due date, and its menu for the Tasks page.
export { closeDuePicker, duePickerOpen } from './extensions/due-date';
export { DuePicker } from './due-picker';

export {
  ARROW_UP_INTO_TITLE,
  BACKSPACE_INTO_TITLE,
  type BackspaceIntoTitleDetail,
} from './extensions/title-handoff';
export {
  COMMENT_ADD_EVENT,
  COMMENT_OPEN_EVENT,
  anchorRange,
  rangeRect,
  revealThread,
  selectionAnchor,
  showCommentThreads,
  showPendingComment,
  threadRange,
  type SelectionAnchor,
  type ShownThread,
} from './extensions/comments';
export { highlightTargetNode } from './extensions/highlight-target';
// PEN-177: session detail, a note's shape and typing by block position and length.
export { attachNoteUsage, NoteUsage } from './usage';
// Plugin API 2 (PEN-367, PEN-364, PEN-361): suggesters, editor actions and list zoom.
export { type PluginEditorServices } from './extensions/plugin-suggest';
export { actionApplies, runPluginAction } from './extensions/plugin-actions';
export {
  type BaseEmbedAsk,
  type BaseEmbedServices,
  type BaseLayoutMount,
  type ShownBaseEmbed,
} from './extensions/base-embed';
// Templates and Note Composer (PEN-363, PEN-373): insert a template, extract, link mentions.
export {
  extractedBody,
  extractTarget,
  insertTemplate,
  linkMentions,
  mentionMatcher,
  outgoingOf,
  pointLinks,
  replaceExtracted,
  type ExtractTarget,
  type LeaveBehind,
  type MentionMatcher,
  type MentionTarget,
  type Outgoing,
} from './composer';
export { EXTRACT_EVENT } from './extensions/templates';
