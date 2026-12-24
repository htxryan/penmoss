/** Search by meaning (local embedding service) host contracts (T76). */

/** Where the embedding service is (T76, A1158): Settings → Semantic Search shows it. */
type DesktopMeaningState =
  | 'off'
  | 'absent'
  | 'downloading'
  | 'opening'
  | 'indexing'
  | 'ready'
  | 'failed'
  | 'starting'
  | 'restarting'
  | 'stopped';

export interface DesktopMeaningStatus {
  readonly state: DesktopMeaningState;
  /** Which start of the service this is: a new one has none of the notes sent before. */
  readonly generation: number;
  readonly enabled: boolean;
  readonly model?: string;
  /** The model's bytes on this Mac, of `totalBytes`; `received` while downloading. */
  readonly modelBytes?: number;
  readonly totalBytes?: number;
  readonly received?: number;
  readonly license?: { readonly name: string; readonly url: string };
  /** Notes with vectors, of the notes sent. */
  readonly indexed: number;
  readonly total: number;
  /** The bytes this Mac's index (the vectors) takes on disk (A1595). */
  readonly indexBytes?: number;
  /** Another copy of the app holds the indexing lease (A1350): this one only searches. */
  readonly leaseElsewhere?: boolean;
  readonly error?: string;
}

/** A note as the page sends it: sections only when the service asked for them. */
export interface DesktopMeaningNote {
  readonly id: string;
  readonly version: string | number;
  readonly title?: string;
  readonly sections?: ReadonlyArray<{
    readonly heading: string | null;
    readonly path: readonly string[];
    readonly text: string;
  }>;
}

export interface DesktopMeaningHit {
  readonly id: string;
  readonly score: number;
  readonly heading: string | null;
  readonly preview: string;
}

export interface DesktopMeaning {
  /** Null where the service does not run. */
  status(): Promise<DesktopMeaningStatus | null>;
  /** Every note of one notebook with its version: answers the ids to send with sections. */
  update(notebookId: string, notes: readonly DesktopMeaningNote[]): Promise<string[]>;
  close(notebookId: string): Promise<void>;
  /** Meaning's hits and its floor (A1155), or null: then search by words alone. */
  search(
    notebookId: string,
    query: string,
    options?: { readonly limit?: number; readonly ids?: readonly string[] },
  ): Promise<{ readonly floor: number; readonly hits: DesktopMeaningHit[] } | null>;
  /** Search opened: the model, at rest while nothing uses it, is made ready (A2060). */
  wake(): Promise<void>;
  /** After a key press or click only, main window only (null otherwise; A1158). */
  setEnabled(on: boolean): Promise<DesktopMeaningStatus | null>;
  /**
   * Delete Model… (A1566): off, then the downloaded model and its vectors deleted from this Mac.
   * After a click, main window only (null otherwise).
   */
  removeModel(): Promise<DesktopMeaningStatus | null>;
  /**
   * Recreate Index… (on) and Delete Index… (off) (A1595): this Mac's vectors deleted, the model
   * kept; on, the notes are indexed again. After a click, main window only (null otherwise).
   */
  removeIndex(): Promise<DesktopMeaningStatus | null>;
  onChange(listener: (status: DesktopMeaningStatus) => void): () => void;
}
