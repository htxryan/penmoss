/**
 * The factory's hidden marker on its own comments (`<!-- penmoss-factory run=… event=… -->`):
 * how it finds its status notes again, and tells them from what people wrote.
 */

/** The marker's name, which every factory comment carries. */
export const MARKER_NAME = 'penmoss-factory';

export interface Marker {
  readonly fields: Readonly<Record<string, string>>;
}

/** The hidden form, and the visible code line Linear's comments carry instead (LD5). */
const MARKER = /<!--\s*penmoss-factory\s+([^>]*?)\s*-->|`penmoss-factory\s+([^`\n]*?)\s*`/g;

export function parseMarkers(body: string): Marker[] {
  return [...body.matchAll(MARKER)].map((m) => ({
    fields: Object.fromEntries(
      (m[1] ?? m[2] ?? '')
        .split(/\s+/)
        .map((pair) => pair.split('='))
        .filter(
          (kv): kv is [string, string] => kv.length === 2 && kv[0] !== '' && kv[1] !== undefined,
        ),
    ),
  }));
}

export function formatMarker(fields: Readonly<Record<string, string>>): string {
  return `<!-- ${MARKER_NAME} ${Object.entries(fields)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ')} -->`;
}

/** Whether a comment names the marker: one of the factory's own notes, not an instruction. */
export const hasMarker = (body: string): boolean => body.includes(MARKER_NAME);
