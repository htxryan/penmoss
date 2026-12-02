/**
 * The Factory UI's single page: static HTML that renders the view from `/events`. Its style and
 * script are their own files (page.css, page.js, checked by tsconfig.page.json), inlined here
 * because the page's CSP allows only inline style and script (A1750).
 */
import { readFileSync } from 'node:fs';

function part(name: string): string {
  return readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
}

export function pageHtml(): string {
  const css = part('page.css');
  const js = part('page.js');
  // Replaced by functions, so a `$` in the style or script stays as it is.
  return part('page.html')
    .replace('/* page.css */', () => css)
    .replace('/* page.js */', () => js);
}
