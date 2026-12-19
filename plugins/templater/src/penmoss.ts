/** The part of `window.penmoss` (the plugin API, v2) Templater's service frame uses (PEN-363). */
export interface PenmossService {
  handle(name: string, handler: (data: unknown) => unknown): () => void;
}

/** What the app tells every request: the day and time in the notebook's time zone, and settings. */
export interface Asked {
  readonly today: string;
  readonly now: string;
  readonly timeZone: string;
  readonly settings: Readonly<Record<string, string | boolean>>;
}

export const penmoss = (window as unknown as { penmoss: PenmossService }).penmoss;
