/**
 * Links the entry's stylesheet before its shared chunks' (A2005). The entry's holds the app's
 * shared styles (`styles.css`), and a component's stylesheet must come after them to win a tie.
 * Vite links it last, so a component whose code landed in a shared chunk lost its padding or font
 * in a build and not in development.
 */
import type { Plugin } from 'vite';

const STYLESHEET = /<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g;

/** `html` with the stylesheets that end in one of `first` moved ahead of its other ones. */
export function linkFirst(html: string, first: readonly string[]): string {
  const links = [...html.matchAll(STYLESHEET)];
  const isFirst = ([, href]: RegExpMatchArray) => first.some((file) => href?.endsWith(file));
  const ordered = [...links.filter(isFirst), ...links.filter((link) => !isFirst(link))];
  let at = 0;
  return html.replace(STYLESHEET, () => ordered[at++]![0]);
}

export function sharedStylesFirst(): Plugin {
  return {
    name: 'penmoss-shared-styles-first',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html, { chunk }) => linkFirst(html, [...(chunk?.viteMetadata?.importedCss ?? [])]),
    },
  };
}
