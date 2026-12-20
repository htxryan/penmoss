/** The part of `window.penmoss` (the plugin API, v2) a service frame uses (PEN-391). */
export interface PenmossService {
  handle(name: string, handler: (data: unknown) => unknown): () => void;
}

export const penmoss = (window as unknown as { penmoss: PenmossService }).penmoss;
