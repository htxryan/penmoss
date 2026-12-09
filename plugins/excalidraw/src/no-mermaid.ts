/**
 * Mermaid, as Excalidraw's agent view has it (PEN-296 T5): not at all. Excalidraw loads it only
 * for its Mermaid-to-diagram dialog, which a view never opens; without it the view is a quarter
 * of the size.
 */
export function parseMermaidToExcalidraw(): never {
  throw new Error('Mermaid is not in this view');
}
export default {};
