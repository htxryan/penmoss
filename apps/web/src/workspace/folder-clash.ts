/** Names for a folder moved beside one of its name (PEN-311 item 10). */

/** The first "Name 2", "Name 3"… that no folder in `taken` has, case aside. */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((each) => each.trim().toLocaleLowerCase()));
  for (let n = 2; ; n += 1) {
    const next = `${name} ${n}`;
    if (!used.has(next.toLocaleLowerCase())) return next;
  }
}
