/**
 * Where a note's frontmatter ends, without parsing it (no dependencies): the opening `---` line,
 * the YAML, the closing `---` line and the one blank line after it. History's Copy, the version
 * summary and the markdown source view cut a note's markdown here; `./frontmatter` parses what is
 * inside.
 */
const FENCE = /^---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)(?:\r?\n)?/;

export interface FrontmatterSplit {
  /** The fence and what it holds, with the blank line after it; empty when there is none. */
  readonly frontmatter: string;
  readonly body: string;
}

/** The markdown cut where its frontmatter ends; all body when it has none. */
export function splitFrontmatter(markdown: string): FrontmatterSplit {
  const fence = FENCE.exec(markdown);
  if (!fence) return { frontmatter: '', body: markdown };
  return { frontmatter: fence[0], body: markdown.slice(fence[0].length) };
}
