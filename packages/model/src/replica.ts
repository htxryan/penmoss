import type { KeyRef, NoteLink } from '@penmoss/core/links';
import type { ExtractedTask } from '@penmoss/core/tasks';
import type { EngineName } from './record';

/**
 * Name of the shared root type that holds a note's ProseMirror document.
 * The @y/prosemirror binding is configured to use it.
 */
export const NOTE_ROOT = 'prosemirror';

/** What an update changed, beyond its bytes. */
export interface UpdateInfo {
  /**
   * It changed the note's comments and nothing else (T48, A770): not an edit, so it bumps no
   * `updated` time and no place in Recent.
   */
  readonly commentsOnly: boolean;
}

export type UpdateListener = (update: Uint8Array, origin: unknown, info?: UpdateInfo) => void;

/**
 * One replica of a note's Yjs document. The replica keeper, the IndexedDB store
 * and the git engine only speak this interface, which keeps them
 * independent of the Yjs version behind it (ADR 0003).
 */
export interface Replica {
  readonly engine: EngineName;
  readonly clientId: number;
  applyUpdate(update: Uint8Array, origin?: unknown): void;
  encodeStateAsUpdate(stateVector?: Uint8Array): Uint8Array;
  encodeStateVector(): Uint8Array;
  /** Fires after every transaction that changed the document, local or remote. */
  onUpdate(listener: UpdateListener): () => void;
  /** Visible text, one line per text block (for search, previews and IndexedDB). */
  plainText(): string;
  /** The note's wikilinks and embeds (T16), for the local backlinks and graph index. */
  links?(): NoteLink[];
  /** Bare sequential key mentions (e.g. `PEN-342`) in prose, for dynamic backlinks and graph. */
  keyRefs?(): KeyRef[];
  /** The first picture in the note's body, its `src` (PEN-270). */
  picture?(): string | undefined;
  /** Checklist items and stacked checkbox line symbols in the note's body (PEN-214). */
  tasks?(): ExtractedTask[];
  destroy(): void;
}
