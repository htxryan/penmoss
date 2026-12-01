/**
 * The editor's line icons, drawn as the app's are (`packages/ui` Icon): a 24-unit path stroked at
 * 1.5, decorative (the button carrying it is named). The paths the app's icon set shares are here
 * once.
 */
const SVG = 'http://www.w3.org/2000/svg';

/** The app's icons by name (`packages/ui` Icon), for the editor's own buttons. */
export const ICON_PATHS = {
  check: 'm5 12.5 4.5 4.5L19 7.5',
  pencil: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17zM14 7l3 3',
  trash: 'M5 7h14M10 4h4M7 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h5.4a1.5 1.5 0 0 0 1.5-1.4L17 7',
} as const;

/** A line icon of `path`, `size` pixels square. */
export function lineIcon(doc: Document, path: string, size = 18): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({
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
    svg.setAttribute(name, value);
  }
  const shape = doc.createElementNS(SVG, 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}
