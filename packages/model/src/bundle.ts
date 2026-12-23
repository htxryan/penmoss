/**
 * What crosses between notebooks (PEN-217) and what an import brings in (PEN-208): folders,
 * notes as whole Yjs documents, and the files the notes show. The notebook engine takes one in
 * (`LocalTransfer.take`), as the Mac's transfer does.
 */
import type { PropertySchema } from '@penmoss/core/properties';
import type { SortMode } from '@penmoss/core/workspace';

/** A folder in a bundle: its id where it came from, name, parent's id in the bundle and sort. */
export interface BundleFolder {
  readonly id: string;
  readonly name: string;
  /**
   * Its parent's id in the bundle; a folder that isn't in the bundle is one already in the
   * notebook it goes to (a second import's); null: the place the bundle goes.
   */
  readonly parent: string | null;
  readonly sortMode: SortMode;
  /** Its place among its siblings, kept in a folder that crosses with them. */
  readonly position?: string;
  /** Its subfolders and notes share one Manual order (T62 item 6). */
  readonly together?: true;
  /** Its AI Descriptions value (PEN-161). */
  readonly aiDescription?: 'on' | 'off';
  /** Its key counter (A1893), which goes with a folder that moves, never with a copy. */
  readonly keyPrefix?: string;
  readonly keyFloor?: number;
  readonly keyInherit?: boolean;
}

/** A note in a bundle: its id where it came from, title, folder's id, and its whole document. */
export interface BundleNote {
  readonly id: string;
  readonly title: string;
  /** As a folder's `parent`. */
  readonly parent: string | null;
  /** The note's document as one update (`encodeStateAsUpdate`). */
  readonly state: Uint8Array;
  /** Its place among its siblings, kept in a folder that crosses with them. */
  readonly position?: string;
  /**
   * A note made for this bundle (an import's): taken in as it is, under its own id, its links
   * already pointing where they go. Otherwise it is a copy (`copyNote`) under a new id.
   */
  readonly fresh?: boolean;
}

/** What crosses: the folders (parents first), the notes, and the files the notes show. */
export interface TransferBundle {
  readonly folders: readonly BundleFolder[];
  readonly notes: readonly BundleNote[];
  /** The property types of the notebook they come from; the notes take the ones they use. */
  readonly properties?: PropertySchema;
  /** Each file by its path as notes write it (`attachments/<sha256>.<ext>`). */
  readonly files: Readonly<Record<string, Uint8Array>>;
  /** Files the notes show that neither this device nor the notebook had, so not copied. */
  readonly missingFiles: number;
}
