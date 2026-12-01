/**
 * A note's body as a deep delta's JSON (`toDeltaDeep().toJSON()`), which the readers that walk the
 * body without the editor's schema share: a node (`name`, absent for the root), its attributes,
 * and its children's inserts (text runs with their marks, or nodes). The live lib0 delta that
 * `unsupported.ts` walks is another shape.
 */
export interface DeltaJson {
  readonly type?: string;
  readonly name?: string;
  readonly attrs?: Readonly<Record<string, { readonly value?: unknown }>>;
  readonly insert?: string | DeltaJson[];
  /** A text run's marks, by name (the binding's formatting attributes). */
  readonly format?: Readonly<Record<string, Readonly<Record<string, unknown>> | null>> | null;
  readonly children?: DeltaJson[];
}
