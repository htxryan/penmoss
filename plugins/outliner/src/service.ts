/**
 * Outliner's service (PEN-361): Move Item Up and Down, Zoom In and Zoom Out, on the list the
 * caret is in. It reaches nothing else; the app shows the zoom.
 */
import { moveItem, type List } from './outline';
import { penmoss } from './penmoss';

const listOf = (data: unknown) => (data as { readonly list: List }).list;

const move = (direction: -1 | 1) => (data: unknown) => {
  const moved = moveItem(listOf(data), direction);
  return moved ? { list: { items: moved.map(({ id, depth }) => ({ id, depth })) } } : null;
};

penmoss.editor.onAction('move-up', move(-1));
penmoss.editor.onAction('move-down', move(1));
penmoss.editor.onAction('zoom-in', (data) => ({ focus: listOf(data).cursor }));
penmoss.editor.onAction('zoom-out', () => ({ focus: null }));
