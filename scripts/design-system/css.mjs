// Reading the app's and the site's stylesheets for the design system (scripts/design-system.mjs):
// blocks, custom properties and their notes, and color-mix worked out as the browser does.
import { REM, mix } from './sources.mjs';

// ---------------------------------------------------------------------------------------------
// CSS reading

/** @param {string} css */
export const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * The body of every top-level block whose selector is exactly `selector`, joined.
 * @param {string} css @param {string} selector
 */
export function blocks(css, selector) {
  const text = stripComments(css);
  const out = [];
  let at = 0;
  for (;;) {
    const start = text.indexOf(`${selector} {`, at);
    if (start < 0) break;
    if (start > 0 && !/\n\s*$/.test(text.slice(0, start))) {
      at = start + 1;
      continue;
    }
    let depth = 0;
    let i = text.indexOf('{', start);
    const open = i;
    for (; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}' && --depth === 0) break;
    }
    out.push(text.slice(open + 1, i));
    at = i + 1;
  }
  return out.join('\n');
}

/**
 * `--name: value;` declarations in a block body, in order, as [name, value].
 * @param {string} body
 * @returns {[string, string][]}
 */
export function customProperties(body) {
  /** @type {[string, string][]} */
  const out = [];
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out.push([String(match[1]), String(match[2]).replace(/\s+/g, ' ').trim()]);
  }
  return out;
}

/**
 * Every custom property a stylesheet declares on `:root` (any media), for the test.
 * @param {string} css
 */
export function rootProperties(css) {
  return customProperties(blocks(css, ':root')).map(([name]) => name);
}

/**
 * The comment just above each `--name:` line, as that token's usage.
 * @param {string} css
 */
export function propertyComments(css) {
  /** @type {Map<string, string>} */
  const notes = new Map();
  let pending = '';
  for (const line of css.split('\n')) {
    const comment = /^\s*\/\*\s*(.*?)\s*\*\/\s*$/.exec(line);
    if (comment) {
      pending = comment[1] ?? '';
      continue;
    }
    const decl = /^\s*(--[\w-]+)\s*:[^;]*;\s*(?:\/\*\s*(.*?)\s*\*\/)?/.exec(line);
    if (decl) {
      const note = decl[2] ?? pending;
      if (note) notes.set(String(decl[1]), note);
      pending = '';
      continue;
    }
    if (line.trim() === '' || /[{}]/.test(line)) pending = '';
  }
  return notes;
}

// ---------------------------------------------------------------------------------------------
// Values

/** @param {string} value */
export const toPx = (value) => {
  const rem = /^(-?[\d.]+)rem$/.exec(value);
  if (rem) return `${+(Number(rem[1]) * REM).toFixed(2)}px`;
  return value;
};

/** @param {string} hex @param {number} alpha */
const hexAlpha = (hex, alpha) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0')}`;

/**
 * `color-mix(in oklab, …)` as the browser works it out for the stylesheet's two forms: a colour
 * with transparent (the colour at that alpha) and two opaque colours (an OKLab mix, colour.ts).
 * `vars` resolves `var(--x)`.
 * @param {string} expression @param {Record<string, string>} vars
 * @returns {string | null}
 */
export function evaluateColourMix(expression, vars) {
  const inner = /^color-mix\(in oklab,\s*(.*)\)$/.exec(expression.trim());
  if (!inner) return null;
  const parts = splitTop(inner[1] ?? '').map((part) => {
    const m = /^(.*?)(?:\s+([\d.]+)%)?$/.exec(part.trim());
    return {
      colour: (m?.[1] ?? '').trim(),
      weight: m?.[2] === undefined ? null : Number(m[2]) / 100,
    };
  });
  const [pa, pb] = parts;
  if (parts.length !== 2 || !pa || !pb) return null;
  /** @param {string} colour */
  const resolve = (colour) => {
    if (colour === 'transparent') return 'transparent';
    const v = /^var\((--[\w-]+)\)$/.exec(colour);
    const value = v ? vars[String(v[1])] : colour;
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  };
  const [a, b] = [resolve(pa.colour), resolve(pb.colour)];
  if (a === null || b === null) return null;
  const [wa, wb] = [pa.weight, pb.weight];
  const weightB = wb ?? (wa === null ? 0.5 : 1 - wa);
  if (b === 'transparent') return hexAlpha(a, 1 - weightB);
  if (a === 'transparent') return hexAlpha(b, weightB);
  return mix(a, b, weightB);
}

/**
 * Splits on commas outside parentheses.
 * @param {string} text
 */
function splitTop(text) {
  /** @type {string[]} */
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') depth -= 1;
    else if (text[i] === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out;
}

/**
 * Every `color-mix(…)` inside a value (a shadow) worked out.
 * @param {string} value @param {Record<string, string>} vars
 */
export function evaluateInside(value, vars) {
  let out = '';
  let at = 0;
  for (;;) {
    const start = value.indexOf('color-mix(', at);
    if (start < 0) return out + value.slice(at);
    let depth = 0;
    let i = start;
    for (; i < value.length; i += 1) {
      if (value[i] === '(') depth += 1;
      else if (value[i] === ')' && --depth === 0) break;
    }
    const colour = evaluateColourMix(value.slice(start, i + 1), vars);
    if (colour === null) return null;
    out += value.slice(at, start) + colour;
    at = i + 1;
  }
}
