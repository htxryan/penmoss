/**
 * Footnotes and hidden comments written before Penmoss modelled them (PEN-362, PEN-366) turn into
 * footnotes and comments when their note opens for editing: core's `legacySyntaxUpgrades` says
 * which top-level blocks read differently now, only where the note's markdown stays byte for byte
 * the same, so its file never changes. One change, not an undo step. Most notes have nothing to
 * upgrade, and the check is a scan of their text.
 */
import type { Editor } from '@tiptap/core';
import { schema as coreSchema } from '@penmoss/core/schema';

/** Upgrades the open note's old footnotes and comments, once the codec has loaded. */
export function upgradeLegacySyntax(editor: Editor): Promise<boolean> {
  return import('@penmoss/core/markdown-upgrade').then(
    ({ legacySyntaxUpgrades }) => {
      if (editor.isDestroyed || !editor.isEditable) return false;
      const { state } = editor;
      let upgrades;
      try {
        upgrades = legacySyntaxUpgrades(coreSchema.nodeFromJSON(state.doc.toJSON()));
      } catch {
        return false;
      }
      if (upgrades.length === 0) return false;
      const offsets: number[] = [];
      state.doc.forEach((_block, offset) => offsets.push(offset));
      const tr = state.tr;
      // Last first, so each replacement leaves the earlier blocks' positions as they were.
      for (const { index, block } of [...upgrades].reverse()) {
        const from = offsets[index];
        if (from === undefined) continue;
        const to = from + state.doc.child(index).nodeSize;
        tr.replaceWith(from, to, editor.schema.nodeFromJSON(block.toJSON()));
      }
      editor.view.dispatch(tr.setMeta('addToHistory', false));
      return true;
    },
    () => false,
  );
}
