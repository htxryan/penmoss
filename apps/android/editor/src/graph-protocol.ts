/**
 * The graph page's bridge (T40 P7, LK7, LK8; A478): a second page in the APK,
 * `graph.html`, on the same `penmossNative` listener, origin, CSP and request
 * blocking as the editor page (A293). The app sends the phone's notes and the
 * links between them from Room, what to show (every note, or the notes within
 * a few links of one) and the theme; the page lays the graph out with the web's
 * own code (`@penmoss/ui/graph`) and says what it shows and which note to open.
 * It holds no note content, so it never sees Yjs.
 *
 * Version 1 grows by adding messages, as the editor's does (A300).
 * `apps/android/contract/graph-v1.json` holds an example of every message;
 * this file's tests and the Kotlin `GraphProtocol` tests both check it.
 */
import type { GraphTuning } from '@penmoss/core/graph-tuning';
import { createProtocolParser } from './bridge-schema/codec';
import { GRAPH_DEPTHS, TO_GRAPH_PROTOCOL } from './bridge-schema/graph';
import { GRAPH_VERSION } from './bridge-schema/patterns';

export { GRAPH_DEPTHS, GRAPH_VERSION };

/** A note as the graph draws it: its title, its top-level folder (its colour) and its links. */
export interface GraphNote {
  readonly id: string;
  readonly title: string;
  /** The note's top-level folder, or null at the top level. */
  readonly group: string | null;
  readonly links: readonly string[];
  /** Its links to notes that do not exist, by the name written (PEN-379). */
  readonly unresolved?: readonly string[];
  /** The notebook's pictures and files it shows (PEN-379). */
  readonly attachments?: readonly { readonly path: string; readonly name: string }[];
}

/** A colour group (PEN-379): the notes its search found, in one of the eight colours. */
interface GraphColourEntry {
  readonly colour: number;
  readonly ids: readonly string[];
}

/** What the graph's filters show (PEN-379); the app runs the searches and sends their notes. */
export interface GraphViewMessage {
  /** The notes the Filter field's search found; null with no search. */
  readonly ids: readonly string[] | null;
  readonly unresolved: boolean;
  readonly attachments: boolean;
  readonly colourGroups: readonly GraphColourEntry[];
  /** The Display and Forces sliders (Ryan's answer); Penmoss's own when absent. */
  readonly tuning?: GraphTuning;
}

/** A top-level folder, in the order the lists show them; null is the top level itself. */
export interface GraphGroupEntry {
  readonly id: string | null;
  readonly name: string;
}

export type GraphScopeMessage =
  | { readonly kind: 'global' }
  | { readonly kind: 'local'; readonly noteId: string; readonly depth: number };

export type ToGraph =
  /** The phone's notes and links, sent again whenever Room's change. */
  | {
      readonly v: 1;
      readonly type: 'graph';
      readonly notes: readonly GraphNote[];
      readonly groups: readonly GraphGroupEntry[];
    }
  /** What to show: every note, or the notes within `depth` links of one. */
  | { readonly v: 1; readonly type: 'scope'; readonly scope: GraphScopeMessage }
  /** A note picked in the search field: shown in the middle with its chip. */
  | { readonly v: 1; readonly type: 'focus'; readonly noteId: string }
  /** The Filter, Unresolved Links, Attachments and colour groups (PEN-379). */
  | { readonly v: 1; readonly type: 'view'; readonly view: GraphViewMessage }
  /** The theme to draw with (A305), as the editor page gets it. */
  | {
      readonly v: 1;
      readonly type: 'theme';
      readonly theme: Readonly<Record<string, unknown>>;
      readonly variant: 'light' | 'dark';
    };

export type FromGraph =
  | { readonly v: 1; readonly type: 'ready' }
  /** What the page shows now, after each graph or scope: for the app's count and TalkBack. */
  | { readonly v: 1; readonly type: 'shown'; readonly notes: number; readonly links: number }
  /** The chip was tapped: open this note. */
  | { readonly v: 1; readonly type: 'open'; readonly noteId: string };

/** Reads a message from the app; null for anything malformed or of another version. */
export const parseToGraph: (raw: string) => ToGraph | null =
  createProtocolParser<ToGraph>(TO_GRAPH_PROTOCOL);

export function encodeFromGraph(message: FromGraph): string {
  return JSON.stringify(message);
}
