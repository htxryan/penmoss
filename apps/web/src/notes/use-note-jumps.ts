/**
 * Deep-link jumps into an open note: heading links (`[[Note#Heading]]`, T44, PEN-361) and task
 * links (`/notes/<id>?task=<index>`, PEN-214) scroll to and briefly highlight the target block.
 */
import { findHeading } from '@penmoss/core/line-symbols';
import { findCheckboxSymbol } from '@penmoss/core/tasks';
import { highlightTargetNode, revealPosition, type CollabEditor } from '@penmoss/editor';
import { useEffect, type RefObject } from 'react';

export function useNoteJumps({
  ready,
  heading,
  task,
  editorRef,
}: {
  readonly ready: boolean;
  readonly heading: string | null;
  readonly task: number | null;
  readonly editorRef: RefObject<CollabEditor | null>;
}) {
  // A link to a heading (`[[Note#Heading]]`) scrolls to it once the note shows.
  useEffect(() => {
    const collab = editorRef.current;
    if (!ready || !heading || !collab) return;
    // With or without its leading symbols (T44, A748): `## ? Open questions` is "Open questions".
    const headings: Array<{ offset: number; text: string }> = [];
    collab.editor.state.doc.forEach((node, offset) => {
      if (node.type.name === 'heading') headings.push({ offset, text: node.textContent });
    });
    const index = findHeading(
      headings.map((entry) => entry.text),
      heading,
    );
    if (index < 0) return;
    const found = headings[index]!.offset;
    // A heading in a folded section shows first (PEN-361): its folds open.
    revealPosition(collab.editor.view, found + 1);
    const dom = collab.editor.view.nodeDOM(found);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start' });
    highlightTargetNode(collab.editor, found);
    const timer = setTimeout(() => highlightTargetNode(collab.editor, null), 2000);
    return () => {
      clearTimeout(timer);
      highlightTargetNode(collab.editor, null);
    };
  }, [ready, heading, editorRef]);

  // A jump from the Tasks page (`/notes/<id>?task=<index>`, PEN-214) scrolls to and flashes the task.
  useEffect(() => {
    const collab = editorRef.current;
    if (!ready || task === null || !collab) return;
    const offsets: number[] = [];
    const textBlocks = new Set(['paragraph', 'heading']);
    const visit = (node: typeof collab.editor.state.doc, pos: number, skipOwnSymbol: boolean) => {
      const name = node.type.name;
      if (name === 'codeBlock') return;
      if (name === 'taskItem') {
        offsets.push(pos);
        let firstSkipped = false;
        node.forEach((child, offset) => {
          const isFirstBlock = !firstSkipped && textBlocks.has(child.type.name);
          if (isFirstBlock) firstSkipped = true;
          visit(child, pos + 1 + offset, isFirstBlock);
        });
        return;
      }
      if (textBlocks.has(name)) {
        if (!skipOwnSymbol && findCheckboxSymbol(node.textContent)) {
          offsets.push(pos);
        }
        return;
      }
      node.forEach((child, offset) => {
        visit(child, pos + (name === 'doc' ? 0 : 1) + offset, false);
      });
    };
    visit(collab.editor.state.doc, 0, false);
    const targetPos = offsets[task];
    if (targetPos === undefined) return;
    const dom = collab.editor.view.nodeDOM(targetPos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'center' });
    highlightTargetNode(collab.editor, targetPos);
    const timer = setTimeout(() => highlightTargetNode(collab.editor, null), 2000);
    return () => {
      clearTimeout(timer);
      highlightTargetNode(collab.editor, null);
    };
  }, [ready, task, editorRef]);
}
