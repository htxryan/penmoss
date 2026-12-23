import { describe, expect, it } from 'vitest';
import { linkFirst } from '../../shared-styles-first';

// A2005: the entry's stylesheet holds the shared styles, so a component's comes after it.
describe('the stylesheets of a build', () => {
  const link = (name: string) => `<link rel="stylesheet" crossorigin href="/assets/${name}">`;

  it('link the entry’s first, and keep the others in their order', () => {
    const html = `<head>
<link rel="modulepreload" href="/assets/desktop.js">
${link('desktop-1.css')}
${link('graph-2.css')}
${link('main-3.css')}
</head>`;
    expect(linkFirst(html, ['assets/main-3.css'])).toBe(`<head>
<link rel="modulepreload" href="/assets/desktop.js">
${link('main-3.css')}
${link('desktop-1.css')}
${link('graph-2.css')}
</head>`);
  });

  it('leave a page without any as it is', () => {
    expect(linkFirst('<head></head>', ['assets/main.css'])).toBe('<head></head>');
  });
});
