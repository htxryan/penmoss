/**
 * Drag and keyboard column resizing for `TableView` (PEN-269, PEN-409): tracks live pointer-drag
 * widths locally so resizing stays smooth, then persists `columnSize` on the view when let go or
 * stepped with ArrowLeft / ArrowRight.
 */
import { type BaseView, columnSizeKey, withSetting } from '@penmoss/core/bases';
import type * as Y from '@y/y';
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { saveView } from './model';

export function useColumnResize({
  doc,
  view,
  widthOf,
}: {
  readonly doc: Y.Doc;
  readonly view: BaseView;
  readonly widthOf: (id: string) => number;
}) {
  const [widths, setWidths] = useState<Record<string, number>>({});

  const saveWidth = (id: string, width: number) => {
    const current = view.settings?.['columnSize'];
    const sizes =
      current && typeof current === 'object' && !Array.isArray(current)
        ? { ...(current as Record<string, number>) }
        : {};
    Object.defineProperty(sizes, columnSizeKey(id), {
      value: width,
      enumerable: true,
      writable: true,
    });
    saveView(doc, withSetting(view, 'columnSize', sizes));
    setWidths((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)),
    );
  };

  const startResize = (id: string, event: PointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widthOf(id);
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    let width = startWidth;
    const onMove = (move: globalThis.PointerEvent) => {
      width = Math.max(60, Math.min(800, Math.round(startWidth + move.clientX - startX)));
      setWidths((current) => ({ ...current, [id]: width }));
    };
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      saveWidth(id, width);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };

  const resizeByKey = (id: string, event: KeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? 40 : 10;
    const width = widthOf(id);
    if (event.key === 'ArrowLeft') saveWidth(id, Math.max(60, width - step));
    else if (event.key === 'ArrowRight') saveWidth(id, Math.min(800, width + step));
    else return;
    event.preventDefault();
  };

  return { widths, startResize, resizeByKey };
}
