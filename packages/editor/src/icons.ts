/**
 * The editor's line icons, drawn from `@penmoss/core/icon-paths` on the app's 24-unit grid
 * stroked at 1.5, decorative (the button carrying it is named).
 */
import { EDITOR_ICON_SHAPES, type EditorIconName, type IconShape } from '@penmoss/core/icon-paths';

const SVG = 'http://www.w3.org/2000/svg';

export type { EditorIconName };

/** A line icon by name from `EDITOR_ICON_SHAPES`, `size` pixels square. */
export function lineIcon(doc: Document, name: EditorIconName, size = 18): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  for (const [attr, value] of Object.entries({
    class: 'i',
    viewBox: '0 0 24 24',
    width: String(size),
    height: String(size),
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  })) {
    svg.setAttribute(attr, value);
  }
  const shapes: readonly IconShape[] = EDITOR_ICON_SHAPES[name];
  for (const shape of shapes) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', shape.d);
    if (shape.filled) {
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('stroke', 'none');
    }
    if (shape.strokeWidth !== undefined) {
      path.setAttribute('stroke-width', String(shape.strokeWidth));
    }
    svg.append(path);
  }
  return svg;
}
