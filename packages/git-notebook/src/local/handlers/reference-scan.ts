/**
 * What a "files" item's text files name that it doesn't have (PEN-335): the scan a kind's code
 * tool falls back to when the host's sandbox can't run it. Plain references only: `src`, `href`,
 * CSS `url()` and `@import`, and JavaScript `import`/`from` of a relative path. Links out of the
 * item (`https:`, `data:`, `#`, `mailto:`) are not its files and are left out.
 */
const REFERENCES = [
  /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi,
  /url\(\s*["']?([^"')]+)["']?\s*\)/gi,
  /@import\s+["']([^"']+)["']/gi,
  /\b(?:import|from)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g,
];

/** Not one of the item's files: a link elsewhere, a fragment, data, a template's placeholder. */
const elsewhere = (ref: string) =>
  /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\{|\$)/i.test(ref) || ref.trim() === '';

/** A reference from `from`, as a path inside the item. */
function resolve(from: string, ref: string): string {
  const base = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
  const clean = ref.trim().split('#')[0]!.split('?')[0]!;
  const out: string[] = [];
  for (const part of (clean.startsWith('/') ? clean.slice(1) : base + clean).split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** Each missing file, with the files that name it. */
export function missingReferences(
  files: Readonly<Record<string, string>>,
  attachments: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  const have = new Set([...Object.keys(files), ...attachments]);
  const missing = new Map<string, string[]>();
  for (const [path, text] of Object.entries(files)) {
    if (!/\.(?:html?|css|m?js)$/i.test(path)) continue;
    for (const pattern of REFERENCES) {
      for (const match of text.matchAll(pattern)) {
        const ref = match[1]!;
        if (elsewhere(ref)) continue;
        const target = resolve(path, ref);
        if (target === '' || have.has(target)) continue;
        const from = missing.get(target) ?? [];
        if (!from.includes(path)) from.push(path);
        missing.set(target, from);
      }
    }
  }
  return missing;
}

/** The scan's answer, in words for an agent. */
export function referenceScanText(
  files: Readonly<Record<string, string>>,
  attachments: readonly string[],
): string {
  const missing = missingReferences(files, attachments);
  if (missing.size === 0) return 'Every file its HTML, CSS and JavaScript name is there.';
  return [...missing]
    .map(([target, from]) => `${target} is missing (named in ${from.join(', ')}).`)
    .join('\n');
}
