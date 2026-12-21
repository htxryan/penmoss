import type { PluginEditorServices } from '../../src/extensions/plugin-suggest';
import type { CodeBlockTheme } from '../../src/extensions/code-preview';

/**
 * A stand-in for the Mermaid plugin (PEN-389): it draws ```mermaid blocks, as a picture of their
 * text, or says what's wrong when a line ends in an arrow, as Mermaid would. Turn it off and on
 * with `on`; listeners hear each change, as the app's plugin services tell the editor.
 */
export function fakeDiagrams(): PluginEditorServices & {
  on: boolean;
  set(on: boolean): void;
  asked: { language: string; source: string; theme: CodeBlockTheme }[];
} {
  const listeners = new Set<() => void>();
  const services = {
    on: true,
    asked: [] as { language: string; source: string; theme: CodeBlockTheme }[],
    set(on: boolean) {
      services.on = on;
      for (const listener of listeners) listener();
    },
    suggesters: () => [],
    codeBlocks: () =>
      services.on
        ? [
            {
              language: 'mermaid',
              title: 'Mermaid Diagram',
              insert: {
                title: 'Diagram: Mermaid',
                command: 'editor.insert.mermaid',
                keywords: ['flowchart'],
              },
            },
          ]
        : [],
    renderCodeBlock: (language: string, source: string, theme: CodeBlockTheme) => {
      services.asked.push({ language, source, theme });
      if (/-->\s*$/.test(source)) return Promise.resolve({ error: 'Parse error on line 2' });
      return Promise.resolve({
        svg: `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 120 80"><text>${source.length}</text></svg>`,
      });
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return services;
}
