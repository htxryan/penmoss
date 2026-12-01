/** The type checks every reader of untrusted JSON shares (a bridge message, a settings map, a file). */

/** A plain object (never null or an array). */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isString = (value: unknown): value is string => typeof value === 'string';

/** The value when it is a string, else null. */
export const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;
