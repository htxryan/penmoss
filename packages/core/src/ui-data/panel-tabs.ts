/**
 * What a note's side panel shows (T51, A936): the note's Metadata (`info`, the Info panel of T41),
 * its Backlinks (PEN-311 item 14), its Footnotes (PEN-362), its Comments (T48), its Version History (T21) or its Local Graph
 * (T17). Plain data in `@penmoss/core` so both the web app and the usage dashboard's session
 * player read one list.
 */
import type { IconName } from './icon-paths';

/** What the note's side panel shows (T51, A936), or null while it is closed. */
export type NotePanelTab = 'info' | 'backlinks' | 'footnotes' | 'comments' | 'history' | 'graph';

/** The side panel's tabs in order: each with its command, which opens it or closes the panel. */
export const PANEL_TABS: ReadonlyArray<{
  readonly tab: NotePanelTab;
  readonly label: string;
  readonly icon: Extract<IconName, 'info' | 'link' | 'footnote' | 'comment' | 'history' | 'graph'>;
  readonly command: string;
}> = [
  { tab: 'info', label: 'Metadata', icon: 'info', command: 'note.backlinks' },
  { tab: 'backlinks', label: 'Links', icon: 'link', command: 'note.backlinksPanel' },
  { tab: 'footnotes', label: 'Footnotes', icon: 'footnote', command: 'note.footnotesPanel' },
  { tab: 'comments', label: 'Comments', icon: 'comment', command: 'note.comments' },
  { tab: 'history', label: 'History', icon: 'history', command: 'note.history' },
  { tab: 'graph', label: 'Local Graph', icon: 'graph', command: 'note.localGraph' },
];
