/**
 * Comments in Pages' Source (PEN-297 T8): a marker in the gutter at the first line of each open
 * thread on the file shown, which shows the thread in the app's Comments when chosen.
 */
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, gutter, GutterMarker } from '@codemirror/view';

/** A thread as `comments.list` gives it to a frame. */
export interface ShownThread {
  readonly id: string;
  readonly status: 'open' | 'resolved';
  readonly place: {
    readonly file: string;
    readonly label: string;
    readonly lines: { readonly from: number; readonly to: number } | null;
    readonly element?: { readonly selector: string; readonly text: string };
  } | null;
}

/** The open threads on a file's lines: the first line each starts on, and the thread. */
export type LineThreads = readonly { readonly line: number; readonly id: string }[];

export const setLineThreads = StateEffect.define<LineThreads>();

const lineThreads = StateField.define<LineThreads>({
  create: () => [],
  update: (value, tr) => {
    for (const effect of tr.effects) if (effect.is(setLineThreads)) return effect.value;
    return value;
  },
});

class ThreadMarker extends GutterMarker {
  constructor(readonly count: number) {
    super();
  }
  override eq(other: ThreadMarker): boolean {
    return other.count === this.count;
  }
  override toDOM(): Node {
    const mark = document.createElement('span');
    mark.className = 'comment-marker';
    mark.setAttribute('data-testid', 'page-comment-marker');
    mark.title = this.count === 1 ? 'Show the Comment' : `Show the ${this.count} Comments`;
    return mark;
  }
}

/** Keeps the gutter as wide as a marker when the file has none. */
class Spacer extends GutterMarker {
  override toDOM(): Node {
    const mark = document.createElement('span');
    mark.className = 'comment-marker-space';
    return mark;
  }
}

/** The open threads on `file`, by the line each starts on. */
export function threadsOnFile(threads: readonly ShownThread[], file: string): LineThreads {
  return threads
    .filter((each) => each.status === 'open' && each.place?.file === file && each.place.lines)
    .map((each) => ({ line: each.place!.lines!.from, id: each.id }));
}

/** The gutter, calling `show` with the thread at a marker chosen. */
export function commentGutter(show: (thread: string) => void): Extension {
  return [
    lineThreads,
    gutter({
      class: 'cm-comments-gutter',
      lineMarker: (view, block) => {
        const line = view.state.doc.lineAt(block.from).number;
        const count = view.state.field(lineThreads).filter((each) => each.line === line).length;
        return count ? new ThreadMarker(count) : null;
      },
      lineMarkerChange: (update) =>
        update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setLineThreads))),
      initialSpacer: () => new Spacer(),
      domEventHandlers: {
        mousedown: (view, block) => {
          const line = view.state.doc.lineAt(block.from).number;
          const thread = view.state.field(lineThreads).find((each) => each.line === line);
          if (!thread) return false;
          show(thread.id);
          return true;
        },
      },
    }),
    EditorView.theme({
      '.cm-comments-gutter .cm-gutterElement': { cursor: 'pointer', padding: '0 2px' },
    }),
  ];
}
