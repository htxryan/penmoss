/**
 * The starts New Page… offers (PEN-297): each a name and the files a new page begins with. The
 * blank page is a working static site: an `index.html` that loads its own style and script.
 */
export interface PageTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly files: Readonly<Record<string, string>>;
}

const BLANK_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main>
      <h1>New Page</h1>
      <p>Edit this page’s files, or ask your agent to build it.</p>
    </main>
    <script type="module" src="app.js"></script>
  </body>
</html>
`;

const BLANK_CSS = `:root {
  color-scheme: light dark;
  font-family: var(--pm-font-ui, system-ui, sans-serif);
}

body {
  margin: 0;
  padding: 24px;
  color: var(--pm-fg, CanvasText);
  background: var(--pm-bg, Canvas);
}
`;

const BLANK_JS = `// This page's script.
`;

const BLANK: PageTemplate = {
  id: 'blank',
  name: 'Blank',
  description: 'An empty page: index.html, style.css and app.js.',
  files: { 'index.html': BLANK_HTML, 'style.css': BLANK_CSS, 'app.js': BLANK_JS },
};

/** Every start, Blank first. */
export const PAGE_TEMPLATES: readonly PageTemplate[] = [BLANK];
