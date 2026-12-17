/**
 * A note's place on the map (PEN-376), read as Obsidian's Maps reads its Marker Coordinates: a
 * text `"lat, lng"` (brackets allowed) or a list of two numbers or numeric texts, latitude first.
 */
export interface Place {
  readonly lat: number;
  readonly lng: number;
}

const inRange = (place: Place): Place | null =>
  Number.isFinite(place.lat) &&
  Number.isFinite(place.lng) &&
  Math.abs(place.lat) <= 90 &&
  Math.abs(place.lng) <= 180
    ? place
    : null;

const number = (value: unknown): number =>
  typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;

/** The place a property's value names, or null when it names none. */
export function placeOf(value: unknown): Place | null {
  if (Array.isArray(value)) {
    if (value.length !== 2) return null;
    const lat = number(value[0]);
    const lng = number(value[1]);
    if (Number.isNaN(lat) || Number.isNaN(lng) || value.some((each) => each === '')) return null;
    return inRange({ lat, lng });
  }
  if (typeof value !== 'string') return null;
  const parts = value
    .trim()
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((part) => part.trim());
  if (parts.length !== 2 || parts.some((part) => part === '')) return null;
  return inRange({ lat: Number(parts[0]), lng: Number(parts[1]) });
}

/** A marker's colour from a property: a CSS colour the frame can draw, or null for the accent. */
export function colourOf(value: unknown): string | null {
  const text = (Array.isArray(value) ? value[0] : value) as unknown;
  if (typeof text !== 'string') return null;
  const colour = text.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(colour)) return colour;
  if (/^(rgb|hsl)a?\([\d\s.,%/-]+\)$/i.test(colour)) return colour;
  if (/^[a-z]{3,20}$/i.test(colour)) return colour.toLowerCase();
  return null;
}

/** The view's Centre setting as a place: the same forms as coordinates. */
export const centreOf = (value: unknown): Place | null => placeOf(value);

/** A place as the Centre setting writes it, rounded to about a metre. */
export function centreText(place: Place): string {
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  return `${round(place.lat)}, ${round(place.lng)}`;
}
