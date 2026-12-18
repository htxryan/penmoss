/**
 * Code blocks a plugin draws (PEN-389; T12 for Mermaid before it): a fenced block whose language
 * a plugin that is on claims (`codeBlocks` in its manifest) shows the picture the plugin's service
 * answers, in place of its text, with Edit and Preview. The plugin is asked with the block's text
 * and the theme's colours, read here when it draws, and draws again when the theme or its mode
 * changes (T28), so pictures follow every theme. Its SVG shows as an image, which runs no script
 * and follows no link, so a plugin's picture can't reach the note or the app.
 *
 * Off (no plugin claims the language), the block is an ordinary code block: nothing in the note
 * changes.
 */

/** A code block a plugin on here draws, as the editor offers it. */
export interface EditorCodeBlock {
  /** The fence's language, `mermaid`. */
  readonly language: string;
  /** Its name in the language list, `Mermaid Diagram`. */
  readonly title: string;
  /** The slash menu's item, when the plugin offers one. */
  readonly insert?: { readonly title: string; readonly keywords?: readonly string[] };
}

/** The theme a picture is drawn in: its colours by token name, and whether it's dark. */
export interface CodeBlockTheme {
  readonly colours: Readonly<Record<string, string>>;
  readonly dark: boolean;
}

/** A plugin's answer: the picture, or what's wrong with the block's text. */
export type CodeBlockPicture = { readonly svg: string } | { readonly error: string };

/** What the code block's view asks of the plugins (`PluginEditorServices`). */
export interface CodeBlockRenderers {
  codeBlocks(): readonly EditorCodeBlock[];
  render(language: string, source: string, theme: CodeBlockTheme): Promise<CodeBlockPicture>;
  /** Called when plugins are turned on or off. */
  subscribe(listener: () => void): () => void;
}

/** The plugin's block for `language`, if one is on. */
export function codeBlockFor(
  renderers: CodeBlockRenderers | undefined,
  language: unknown,
): EditorCodeBlock | null {
  if (!renderers || typeof language !== 'string') return null;
  const wanted = language.trim().toLowerCase();
  if (!wanted) return null;
  return renderers.codeBlocks().find((block) => block.language === wanted) ?? null;
}

/** A theme token as `rgb(…)`, which a plugin's colour maths can read (tokens use other syntaxes). */
function tokenColour(probe: HTMLElement, token: string, fallback: string): string {
  probe.style.color = fallback;
  probe.style.color = `var(${token}, ${fallback})`;
  return getComputedStyle(probe).color || fallback;
}

/** Relative luminance (0 dark … 1 light) of an `rgb(…)` colour. */
function luminance(rgb: string): number {
  const [r = 255, g = 255, b = 255] = (rgb.match(/[\d.]+/g) ?? []).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** The theme in effect at `element`: the colours a picture is drawn in, and the font. */
function codeBlockTheme(element: Element): CodeBlockTheme {
  const doc = element.ownerDocument;
  const probe = doc.createElement('span');
  probe.hidden = true;
  (element.isConnected ? element : doc.body).append(probe);
  try {
    const colour = (token: string, fallback: string) => tokenColour(probe, token, fallback);
    // Without the theme (a page that never set it), the browser's own system colours.
    const colours = {
      bg: colour('--pm-bg', 'Canvas'),
      fg: colour('--pm-fg', 'CanvasText'),
      muted: colour('--pm-muted', 'GrayText'),
      accent: colour('--pm-accent', 'LinkText'),
      border: colour('--pm-border', 'GrayText'),
      raised: colour('--pm-raised', 'Canvas'),
      sidebar: colour('--pm-sidebar', 'Canvas'),
      note: colour('--pm-warn-bg', 'Mark'),
      font: getComputedStyle(probe).getPropertyValue('--pm-font').trim() || 'system-ui, sans-serif',
    };
    return { colours, dark: luminance(colours.bg) < 0.4 };
  } finally {
    probe.remove();
  }
}

/** How long typing must pause before an edited block is drawn again. */
const DRAW_DEBOUNCE_MS = 300;
/** How long theme changes must settle before pictures are drawn again (T28). */
const THEME_REDRAW_MS = 150;

/**
 * The picture under (or instead of) a code block's source. It sets `data-mode` (`preview`: the
 * picture only; `edit`: source and picture) and `data-diagram` (`pending` until scrolled near,
 * `loading`, `rendered`, `error`, `empty`) on the block; the stylesheet shows the source whenever
 * the picture has an error, so a block is never blank. The mode is view state only.
 */
export class CodePreview {
  readonly element: HTMLElement;
  readonly toggle: HTMLButtonElement;
  private readonly output: HTMLElement;
  private readonly message: HTMLElement;
  private source: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticket = 0;
  private destroyed = false;
  /** Whether the picture has come near the viewport: a note's pictures draw as they're scrolled to. */
  private visible = false;
  private observer: IntersectionObserver | null = null;
  private readonly scheme: MediaQueryList | null;
  private readonly onScheme = () => void this.draw();
  /** The page's theme (T28): its id, mode and token values on `<html>`. */
  private readonly theme: MutationObserver | null;
  private themeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly block: EditorCodeBlock,
    private readonly renderers: CodeBlockRenderers,
    source: string,
    private readonly onEdit: () => void,
    /** Start with the source showing: the caret is in it (the plugin came on while typing). */
    editing = false,
  ) {
    this.source = source;
    const doc = host.ownerDocument;
    this.element = doc.createElement('div');
    this.element.className = 'pm-diagram';
    this.element.contentEditable = 'false';
    this.output = doc.createElement('div');
    this.output.className = 'pm-diagram-output';
    this.output.title = 'Edit Diagram';
    // Mermaid's ids as before it was a plugin (PEN-389); another plugin's blocks share one pair.
    const mermaid = block.language === 'mermaid';
    this.output.dataset['event'] = mermaid ? 'editor.mermaid.edit' : 'editor.code-preview.edit';
    this.output.addEventListener('click', (event) => {
      event.preventDefault();
      if (this.host.dataset['mode'] === 'preview') this.setMode('edit');
      this.onEdit();
    });
    this.message = doc.createElement('div');
    this.message.className = 'pm-diagram-error';
    this.message.setAttribute('aria-live', 'polite');
    this.element.append(this.output, this.message);

    this.toggle = doc.createElement('button');
    this.toggle.type = 'button';
    this.toggle.className = 'pm-diagram-toggle';
    // Edit, or Preview while the source shows: one control either way.
    this.toggle.dataset['event'] = mermaid ? 'editor.mermaid.toggle' : 'editor.code-preview.toggle';
    this.toggle.addEventListener('mousedown', (event) => event.preventDefault());
    this.toggle.addEventListener('click', () => {
      const editing = this.host.dataset['mode'] === 'edit';
      this.setMode(editing ? 'preview' : 'edit');
      if (!editing) this.onEdit();
    });

    this.setMode(source.trim() && !editing ? 'preview' : 'edit');
    const win = doc.defaultView;
    this.scheme =
      win && typeof win.matchMedia === 'function'
        ? win.matchMedia('(prefers-color-scheme: dark)')
        : null;
    this.scheme?.addEventListener('change', this.onScheme);
    // Live edits in the theme editor change the tokens many times a second: draw once they settle.
    this.theme =
      typeof MutationObserver === 'function'
        ? new MutationObserver(() => {
            if (this.themeTimer !== null) clearTimeout(this.themeTimer);
            this.themeTimer = setTimeout(() => {
              this.themeTimer = null;
              void this.draw();
            }, THEME_REDRAW_MS);
          })
        : null;
    this.theme?.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-mode', 'style'],
    });
    if (typeof IntersectionObserver === 'function') {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          this.observer?.disconnect();
          this.observer = null;
          this.visible = true;
          void this.draw();
        },
        { rootMargin: '400px 0px' },
      );
      this.observer.observe(host);
    } else {
      this.visible = true;
    }
    void this.draw();
  }

  get language(): string {
    return this.block.language;
  }

  private setMode(mode: 'preview' | 'edit') {
    this.host.dataset['mode'] = mode;
    this.toggle.textContent = mode === 'edit' ? 'Preview' : 'Edit';
    this.toggle.setAttribute('aria-label', mode === 'edit' ? 'Preview Diagram' : 'Edit Diagram');
  }

  /** Shows the source (the caret is going into it). */
  showSource(): void {
    if (this.host.dataset['mode'] === 'preview') this.setMode('edit');
  }

  /** The block's text changed: draw it again once typing pauses. */
  setSource(source: string): void {
    if (source === this.source) return;
    this.source = source;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.draw();
    }, DRAW_DEBOUNCE_MS);
  }

  /** Draws the current source; a newer draw supersedes an older one still in flight. */
  async draw(): Promise<void> {
    const ticket = ++this.ticket;
    const source = this.source;
    if (!source.trim()) {
      this.host.dataset['diagram'] = 'empty';
      this.output.textContent = 'Empty diagram';
      this.message.textContent = '';
      return;
    }
    if (!this.visible) {
      this.host.dataset['diagram'] = 'pending';
      if (!this.output.firstChild) this.output.textContent = 'Diagram';
      return;
    }
    this.host.dataset['diagram'] = 'loading';
    if (!this.output.querySelector('img')) this.output.textContent = 'Drawing diagram…';
    let result: CodeBlockPicture;
    try {
      result = await this.renderers.render(this.block.language, source, codeBlockTheme(this.host));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      result = { error: `Couldn’t draw it (${reason})` };
    }
    if (this.destroyed || ticket !== this.ticket) return;
    if ('svg' in result) {
      this.host.dataset['diagram'] = 'rendered';
      const picture = this.host.ownerDocument.createElement('img');
      picture.className = 'pm-diagram-picture';
      picture.alt = 'Diagram';
      picture.draggable = false;
      // Its size from the start, so the note doesn't jump while the picture decodes.
      const size = svgSize(result.svg);
      if (size) {
        picture.width = size.width;
        picture.height = size.height;
      }
      picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`;
      this.output.replaceChildren(picture);
      this.message.textContent = '';
    } else {
      this.host.dataset['diagram'] = 'error';
      this.output.replaceChildren();
      this.message.textContent = `${titleWord(this.block.title)}: ${result.error}`;
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.scheme?.removeEventListener('change', this.onScheme);
    this.theme?.disconnect();
    if (this.themeTimer !== null) clearTimeout(this.themeTimer);
    this.observer?.disconnect();
  }
}

/** The first word of a block's name, which its errors start with: `Mermaid: …`. */
const titleWord = (title: string) => title.split(/\s+/)[0] || title;

/** An SVG's drawn size from its root's viewBox (as Mermaid writes it), or its width and height. */
function svgSize(svg: string): { width: number; height: number } | null {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0];
  if (!root) return null;
  const box =
    /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(root);
  const attr = (name: string) =>
    Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(root)?.[1]);
  const width = box ? Number(box[1]) : attr('width');
  const height = box ? Number(box[2]) : attr('height');
  return width > 0 && height > 0 ? { width: Math.round(width), height: Math.round(height) } : null;
}
