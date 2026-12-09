/**
 * How many of the status bar's fields fit in one line (PEN-311 item 8): its text never wraps,
 * so the fields from the end go behind a More button, which then needs its own room.
 */
export function fittingFields(
  widths: readonly number[],
  room: number,
  { gap, more }: { readonly gap: number; readonly more: number },
): number {
  const total = (count: number) =>
    widths.slice(0, count).reduce((sum, width) => sum + width, 0) + gap * Math.max(0, count - 1);
  if (total(widths.length) <= room) return widths.length;
  // More takes its place after the last field shown, with a gap before it when one is.
  let count = widths.length - 1;
  while (count > 0 && total(count) + gap + more > room) count -= 1;
  return count;
}
