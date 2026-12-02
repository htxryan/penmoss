/** Pasted HTML (T15): styles, inline `style` plus simple `tag.class` rules from <style>
 * elements (Apple's Cocoa HTML writer and Word put formatting in class rules). */
import { type Context, MAX_STYLE_RULES, MONOSPACE, type Marks, type Style } from './context';

export interface StyleRule {
  readonly tag: string | null;
  readonly className: string | null;
  readonly style: Style;
}

function parseDeclarations(text: string): Style {
  const style: Style = new Map();
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .trim()
      .toLowerCase();
    if (name && value) style.set(name, value.replace(/\s*!important$/, ''));
  }
  return style;
}

/** CSS without its comments (and the `<!--` `-->` Word wraps it in), in one pass. */
function withoutComments(css: string): string {
  let out = '';
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf('/*', at);
    if (open < 0) {
      out += css.slice(at);
      break;
    }
    out += css.slice(at, open);
    const close = css.indexOf('*/', open + 2);
    if (close < 0) break; // An unclosed comment runs to the end.
    at = close + 2;
  }
  return out.replaceAll('<!--', '').replaceAll('-->', '');
}

/**
 * Simple `tag`, `.class` and `tag.class` rules, read in one pass over the
 * text (a rule nested in `@media` counts; the at-rule itself does not).
 */
export function styleRules(source: Document): StyleRule[] {
  const rules: StyleRule[] = [];
  for (const element of source.querySelectorAll('style')) {
    const css = withoutComments(element.textContent ?? '');
    let start = 0;
    let selector: string | null = null;
    for (let at = 0; at < css.length && rules.length < MAX_STYLE_RULES; at++) {
      const char = css[at];
      if (char === '{') {
        selector = css.slice(start, at);
        start = at + 1;
      } else if (char === '}') {
        if (selector !== null) addRules(rules, selector, css.slice(start, at));
        selector = null;
        start = at + 1;
      }
    }
  }
  return rules.slice(0, MAX_STYLE_RULES);
}

function addRules(rules: StyleRule[], selectors: string, declarations: string): void {
  const style = parseDeclarations(declarations);
  if (style.size === 0) return;
  for (const selector of selectors.split(',')) {
    if (rules.length >= MAX_STYLE_RULES) return;
    const simple = /^([a-z][a-z0-9]*)?(?:\.([\w-]+))?$/i.exec(selector.trim());
    if (!simple || (!simple[1] && !simple[2])) continue;
    rules.push({ tag: simple[1]?.toLowerCase() ?? null, className: simple[2] ?? null, style });
  }
}

export function styleOf(element: Element, ctx: Context): Style {
  const style: Style = new Map();
  if (ctx.rules.length > 0) {
    const tag = element.localName;
    for (const rule of ctx.rules) {
      if (rule.tag && rule.tag !== tag) continue;
      if (rule.className && !element.classList.contains(rule.className)) continue;
      for (const [name, value] of rule.style) style.set(name, value);
    }
  }
  const inline = element.getAttribute('style');
  if (inline) for (const [name, value] of parseDeclarations(inline)) style.set(name, value);
  return style;
}

export function isHidden(element: Element, style: Style): boolean {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') return true;
  return style.get('display') === 'none' || style.get('visibility') === 'hidden';
}

/** Bold, italic, strike and code as the element's tag and styles set them (undefined: unchanged). */
export function markChanges(element: Element, style: Style): Partial<Marks> {
  const tag = element.localName;
  const changes: Partial<Marks> = {};
  if (tag === 'b' || tag === 'strong') changes.bold = true;
  if (tag === 'i' || tag === 'em') changes.italic = true;
  if (tag === 's' || tag === 'strike' || tag === 'del') changes.strike = true;
  if (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt') changes.code = true;
  const font = style.get('font') ?? '';
  const weight = style.get('font-weight') ?? (/\bbold\b/.test(font) ? 'bold' : undefined);
  if (weight !== undefined) {
    const numeric = Number.parseInt(weight, 10);
    if (weight === 'bold' || weight === 'bolder' || numeric >= 600) changes.bold = true;
    else if (weight === 'normal' || weight === 'lighter' || numeric > 0) changes.bold = false;
  }
  const fontStyle = style.get('font-style') ?? (/\bitalic\b/.test(font) ? 'italic' : undefined);
  if (fontStyle !== undefined) changes.italic = fontStyle === 'italic' || fontStyle === 'oblique';
  const decoration = `${style.get('text-decoration') ?? ''} ${style.get('text-decoration-line') ?? ''}`;
  if (decoration.includes('line-through')) changes.strike = true;
  const family = style.get('font-family') ?? font;
  if (family && MONOSPACE.test(family)) changes.code = true;
  return changes;
}
