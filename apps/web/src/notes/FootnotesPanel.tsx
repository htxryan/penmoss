/**
 * The open note's footnotes (PEN-362), from its editor: renumbered and retexted as the note
 * changes, here or from another device. A click puts the caret on the footnote's definition (or
 * its reference, when it has none) and scrolls the note there.
 */
import type { FootnoteIndex } from '@penmoss/core/footnotes';
import type { CollabEditor } from '@penmoss/editor';
import { footnoteIndexOf, goToFootnoteAt } from '@penmoss/editor';
import { Footnotes, type FootnoteRow } from '@penmoss/ui/panels/Footnotes';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

/** The panel's rows from the editor's index of the note's footnotes. */
function footnoteRows(index: FootnoteIndex | null): FootnoteRow[] {
  return (index?.entries ?? []).map((entry) => ({
    number: entry.number,
    label: entry.label,
    text: entry.text,
    target: entry.definition ?? entry.references[0] ?? null,
  }));
}

export function FootnotesPanel({ editor }: { editor: CollabEditor | null }) {
  const tiptap = editor?.editor ?? null;
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!tiptap) return () => undefined;
      tiptap.on('transaction', changed);
      return () => {
        tiptap.off('transaction', changed);
      };
    },
    [tiptap],
  );
  // The editor keeps the index, and makes a new one only when the note's footnotes change.
  const index = useSyncExternalStore(subscribe, () =>
    tiptap && !tiptap.isDestroyed ? footnoteIndexOf(tiptap.state) : null,
  );
  const rows = useMemo(() => footnoteRows(index), [index]);
  return (
    <Footnotes
      footnotes={rows}
      onGo={(target) => {
        if (tiptap && !tiptap.isDestroyed) goToFootnoteAt(tiptap.view, target);
      }}
    />
  );
}
