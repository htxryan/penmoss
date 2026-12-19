/**
 * Mermaid's service (PEN-391): draws a ```mermaid block's text as SVG in the app's theme, or says
 * what's wrong with it. It reaches nothing else; `securityLevel: 'strict'` keeps a diagram's text
 * from running script or links, and the app shows the answer as an image.
 */
import mermaid from 'mermaid';
import { penmoss } from './penmoss';
import { sizedSvg, themeVariables, type Colours } from './picture';

interface Asked {
  readonly language: string;
  readonly source: string;
  readonly colours: Colours;
  readonly dark: boolean;
}

let renders = 0;

penmoss.handle('codeblock:render', async (data) => {
  const asked = data as Asked;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: themeVariables(asked.colours, asked.dark),
    // Errors come back as a line of text, not Mermaid's error picture.
    suppressErrorRendering: true,
  });
  const id = `pm-mermaid-${(renders += 1)}`;
  try {
    const { svg } = await mermaid.render(id, asked.source);
    return { svg: sizedSvg(svg) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: message.trim() || 'This diagram couldn’t be drawn.' };
  } finally {
    // Mermaid draws in a temporary element in <body>; a failed render can leave it behind.
    document.getElementById(id)?.remove();
    document.getElementById(`d${id}`)?.remove();
  }
});
