/**
 * Colour maths for the colour picker (T51 item 10, A939): hex text to and from red, green,
 * blue and alpha, and those to and from hue, saturation and value, the colour wheel's terms.
 * Pure, so the picker's behaviour is tested without a page. Hex text itself is parsed and
 * formatted by the theme's colour module, which the theme editor shares.
 */
import { formatHex, parseHex, type Rgba } from '@penmoss/ui/theme';

/** Hue 0–360 (degrees, red at 0), saturation and value 0–1, alpha 0–1. */
export interface Hsva {
  readonly h: number;
  readonly s: number;
  readonly v: number;
  readonly a: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const byte = (value: number) => clamp(Math.round(value), 0, 255);

export function rgbToHsv({ r, g, b, a }: Rgba): Hsva {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === red) h = ((green - blue) / delta) % 6;
    else if (max === green) h = (blue - red) / delta + 2;
    else h = (red - green) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max, a };
}

export function hsvToRgb({ h, s, v, a }: Hsva): Rgba {
  const hue = (((h % 360) + 360) % 360) / 60;
  const sat = clamp(s, 0, 1);
  const val = clamp(v, 0, 1);
  const chroma = val * sat;
  const x = chroma * (1 - Math.abs((hue % 2) - 1));
  const m = val - chroma;
  const [r, g, b] =
    hue < 1
      ? [chroma, x, 0]
      : hue < 2
        ? [x, chroma, 0]
        : hue < 3
          ? [0, chroma, x]
          : hue < 4
            ? [0, x, chroma]
            : hue < 5
              ? [x, 0, chroma]
              : [chroma, 0, x];
  return { r: byte((r + m) * 255), g: byte((g + m) * 255), b: byte((b + m) * 255), a };
}

/** Hex text as hue, saturation, value and alpha; null when it is not a colour. */
export function hexToHsv(text: string): Hsva | null {
  const colour = parseHex(text);
  return colour ? rgbToHsv(colour) : null;
}

export const hsvToHex = (colour: Hsva): string => formatHex(hsvToRgb(colour));

/**
 * A point on the colour wheel as hue and saturation: `x` and `y` from its centre (y down),
 * `radius` its edge. Hue runs clockwise from red at the top, as the wheel's conic gradient
 * draws it; saturation is the distance out, 1 at the edge and beyond.
 */
export function wheelPoint(x: number, y: number, radius: number): { h: number; s: number } {
  const distance = Math.hypot(x, y);
  if (distance === 0 || radius <= 0) return { h: 0, s: 0 };
  let h = (Math.atan2(x, -y) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { h, s: Math.min(1, distance / radius) };
}

/** Where a hue and saturation sit on the wheel, from its centre (the inverse of `wheelPoint`). */
export function wheelPosition(h: number, s: number, radius: number): { x: number; y: number } {
  const angle = (h * Math.PI) / 180;
  return { x: Math.sin(angle) * s * radius, y: -Math.cos(angle) * s * radius };
}
