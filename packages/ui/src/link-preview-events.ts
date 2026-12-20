/**
 * A surface with no link elements of its own (the graph's canvas) asks the app's hover preview
 * (PEN-369) for a note with these events, dispatched from an element marked `data-preview-note`
 * where the note is drawn: HOVER as the pointer comes onto it (`detail.now`: ⌘ held), LEAVE as
 * it goes.
 */
export const PREVIEW_HOVER_EVENT = 'penmoss:preview-hover';
export const PREVIEW_LEAVE_EVENT = 'penmoss:preview-leave';

export interface PreviewHoverDetail {
  readonly now: boolean;
}
