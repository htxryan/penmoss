/**
 * A note's body as a deep delta's JSON (`toDeltaDeep().toJSON()`), and shared helpers for reading
 * delta trees and walking `Y.Node` children without the editor's schema. The live lib0 delta that
 * `unsupported.ts` walks is another shape.
 */
import * as Y from '@y/y';
import { NOTE_ROOT } from './replica';

export interface DeltaJson {
  readonly type?: string;
  readonly name?: string;
  readonly attrs?: Readonly<Record<string, { readonly value?: unknown }>>;
  readonly insert?: string | DeltaJson[];
  /** A text run's marks, by name (the binding's formatting attributes). */
  readonly format?: Readonly<Record<string, Readonly<Record<string, unknown>> | null>> | null;
  readonly children?: DeltaJson[];
}

/** Deep delta JSON of a note document's `body` root. */
export function bodyDeltaJson(doc: Y.Doc): DeltaJson {
  return doc.get(NOTE_ROOT).toDeltaDeep().toJSON() as DeltaJson;
}

/** Shallow delta JSON of a single `Y.Node`. */
export function nodeDeltaJson(node: Y.Node): DeltaJson {
  return node.toDelta().toJSON() as DeltaJson;
}

/** The ProseMirror node type name carried by a `Y.Node`, when set. */
export function nodeName(node: Y.Node): string | undefined {
  const name: unknown = (node as { name?: unknown }).name;
  return typeof name === 'string' ? name : undefined;
}

/** Direct child `Y.Node` instances of `node`, in document order. */
export function childNodes(node: Y.Node): Y.Node[] {
  const ops = nodeDeltaJson(node).children ?? [];
  const out: Y.Node[] = [];
  let offset = 0;
  for (const op of ops) {
    if (typeof op.insert === 'string') {
      offset += op.insert.length;
      continue;
    }
    const count = Array.isArray(op.insert) ? op.insert.length : 1;
    for (let i = 0; i < count; i += 1) {
      const child: unknown = node.get(offset + i);
      if (child instanceof Y.Node) out.push(child);
    }
    offset += count;
  }
  return out;
}

/** Unwraps a delta JSON node attribute (`{ value }` or plain scalar). */
export function deltaAttr(node: DeltaJson, name: string): unknown {
  const raw = node.attrs?.[name];
  return raw && typeof raw === 'object' && 'value' in raw ? raw.value : raw;
}

/** Concatenated plain text of a `DeltaJson` subtree. */
export function deltaText(node: DeltaJson): string {
  let text = '';
  for (const op of node.children ?? []) {
    if (typeof op.insert === 'string') text += op.insert;
    else if (Array.isArray(op.insert)) for (const child of op.insert) text += deltaText(child);
  }
  return text;
}
