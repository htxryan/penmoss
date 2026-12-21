/**
 * Mermaid's service (PEN-391): draws a ```mermaid block's text as SVG in the app's theme, or says
 * what's wrong with it. It reaches nothing else; `securityLevel: 'strict'` keeps a diagram's text
 * from running script or links, and the app shows the answer as an image.
 */
import {
  CODE_BLOCK_RENDER,
  penmossService,
  type CodeBlockRequest,
  type PenmossService,
} from '@penmoss/core/plugin-api';
import mermaid from 'mermaid';
import { sizedSvg, themeVariables, type Colours } from './picture';

export interface MermaidRenderer {
  initialize(config: Record<string, unknown>): void;
  render(id: string, source: string): Promise<{ readonly svg: string }>;
}

let renders = 0;

export function registerService(
  penmoss: PenmossService,
  renderer: MermaidRenderer = mermaid,
): void {
  penmoss.handle(CODE_BLOCK_RENDER, async (data) => {
    const asked = data as CodeBlockRequest;
    renderer.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      themeVariables: themeVariables(asked.colours as unknown as Colours, asked.dark),
      // Errors come back as a line of text, not Mermaid's error picture.
      suppressErrorRendering: true,
    });
    const id = `pm-mermaid-${(renders += 1)}`;
    try {
      const { svg } = await renderer.render(id, asked.source);
      return { svg: sizedSvg(svg) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { error: message.trim() || 'This diagram couldn’t be drawn.' };
    } finally {
      // Mermaid draws in a temporary element in <body>; a failed render can leave it behind.
      if (typeof document !== 'undefined') {
        document.getElementById(id)?.remove();
        document.getElementById(`d${id}`)?.remove();
      }
    }
  });
}

if (typeof globalThis !== 'undefined' && 'penmoss' in globalThis) {
  registerService(penmossService());
}
