/** The screenshots the page sent, checked for shape (core checks the bytes). */
export function screenshotsOf(
  value: unknown,
): Array<{ readonly type: string; readonly bytes: Uint8Array }> | null {
  if (!Array.isArray(value) || value.length > 6) return null;
  const out: Array<{ type: string; bytes: Uint8Array }> = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { type, bytes } = item as { type?: unknown; bytes?: unknown };
    if (typeof type !== 'string' || !(bytes instanceof Uint8Array)) return null;
    out.push({ type, bytes });
  }
  return out;
}
