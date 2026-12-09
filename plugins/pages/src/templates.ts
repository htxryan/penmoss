/**
 * What a new page begins with (PEN-297): a working static site, an `index.html` that loads its
 * own style and script. New Page… is open-ended: what the page becomes is what you describe to
 * your agent, or what you write yourself (A1874), so there are no fixed kinds of page.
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
  font-family: var(--pm-font, system-ui, sans-serif);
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
  description: 'HTML, CSS and a script',
  files: { 'index.html': BLANK_HTML, 'style.css': BLANK_CSS, 'app.js': BLANK_JS },
};

/** What a new page begins with. */
export const PAGE_TEMPLATES: readonly PageTemplate[] = [BLANK];

/** A start's files, as a new page gets them. */
export function templateFiles(template: PageTemplate): Record<string, string> {
  return { ...template.files };
}
