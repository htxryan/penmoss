// The design system's tokens (scripts/design-system.mjs): the app's colours, type, sizes, radii,
// shadows and timings, the site's, the logo's and the badges'.
import { execFileSync } from 'node:child_process';
import {
  COLOUR_GROUPS,
  COLOUR_TOKENS,
  FONT_STACKS,
  NOTEBOOK_BADGE_COLOURS,
  NOTEBOOK_BADGE_INK,
  PENMOSS,
  SITE_BROCHURE_STYLES,
  SITE_CSS,
  SOURCES,
  VARIANTS,
  read,
  root,
  themeVariables,
} from './sources.mjs';
import {
  blocks,
  customProperties,
  evaluateColourMix,
  evaluateInside,
  propertyComments,
  stripComments,
  toPx,
} from './css.mjs';
/** @typedef {import('./sources.mjs').Token} Token */
/** @typedef {import('./sources.mjs').TypeStyle} TypeStyle */
/** @typedef {import('./sources.mjs').Family} Family */

// ---------------------------------------------------------------------------------------------
// The tokens

/** @param {string} cssName */
export const tokenName = (cssName) => cssName.replace(/^--/, '');
/** @param {string} id @returns {string} */
const groupLabel = (id) =>
  COLOUR_GROUPS.find((/** @type {{ id: string }} */ g) => g.id === id)?.label ?? id;

/**
 * Where the app uses its main colours, beyond the theme editor's label.
 * @type {Record<string, string>}
 */
const COLOUR_USAGE = {
  '--pm-bg': 'The page and the note.',
  '--pm-sidebar': 'The sidebar and the rail.',
  '--pm-raised': 'Menus, cards, dialogs, buttons and fields.',
  '--pm-border': 'Hairlines around fields, buttons, menus and dialogs.',
  '--pm-fg': 'Text and icons on pm-bg, pm-sidebar and pm-raised.',
  '--pm-muted': 'Help text, meta, list heads and quiet icons, on pm-bg, pm-sidebar and pm-raised.',
  '--pm-link': 'Links in a note and in the chrome.',
  '--pm-accent':
    'The primary button, the selection in a list, toggles that are on, the focus colour.',
  '--pm-on-accent': 'Text and icons on pm-accent.',
  '--pm-danger': 'Destructive buttons and errors.',
  '--pm-success': 'Done, saved and synced states.',
  '--pm-warn-bg': 'A warning banner, under pm-fg.',
  '--pm-agent': "An agent's edits in a note, apart from the person's own.",
  '--pm-highlight-bg': '==Highlighted== text in a note.',
  '--pm-search-match': 'Search matches in a note.',
  '--pm-shadow-color': 'The tint every shadow and the scrim are mixed from.',
};

/** @type {Record<string, string>} */
const DERIVED_USAGE = {
  '--pm-hover': 'The hover fill of a row, a menu item or a bar control.',
  '--pm-code-bg': 'Code blocks and inline code.',
  '--pm-focus': 'The keyboard focus ring.',
  '--pm-active': 'A pressed control; the open note in the sidebar.',
  '--pm-drop': 'A drop target while dragging.',
  '--pm-scrim': 'The scrim behind a dialog or sheet.',
  '--pm-accent-soft': 'A selected row, a chosen chip.',
  '--pm-accent-line': 'An accent hairline: a selected card, a callout of the accent.',
  '--pm-agent-soft': "The fill behind an agent's edit.",
  '--pm-border-strong': 'A field or control border that must read (3:1 on its ground).',
  '--pm-border-soft': 'Dividers inside a group: list rows, bar groups.',
  '--pm-danger-soft': 'The fill of a danger banner or a destructive row on hover.',
  '--pm-accent-softer': 'A quiet accent panel, such as a one-time secret.',
};

/** @returns {Token[]} */
function appColours() {
  /** @type {Token[]} */
  const tokens = [];
  for (const info of COLOUR_TOKENS) {
    const [main, ...aliases] = info.css;
    tokens.push({
      name: tokenName(main),
      value: { light: PENMOSS.light[info.key], dark: PENMOSS.dark[info.key] },
      usage: `App, ${groupLabel(info.group)}: ${info.label}.${COLOUR_USAGE[main] ? ` ${COLOUR_USAGE[main]}` : ''} The Penmoss theme's value; each theme sets its own.`,
    });
    for (const alias of aliases) {
      tokens.push({
        name: tokenName(alias),
        value: `{${tokenName(main)}}`,
        usage: `App: the same colour as ${tokenName(main)} (${info.label}).`,
      });
    }
  }
  return tokens;
}

/** base.css's derived colours and shadows, worked out for each variant of the Penmoss theme. */
function appDerived() {
  const css = read(SOURCES.appBase);
  const notes = propertyComments(css);
  const decls = customProperties(blocks(css, ':root'));
  const dark = Object.fromEntries(customProperties(blocks(css, ":root[data-mode='dark']")));
  /** @type {Record<string, Record<string, string>>} */
  const vars = Object.fromEntries(VARIANTS.map((v) => [v, themeVariables(PENMOSS, v)]));
  /** @type {Token[]} */ const colours = [];
  /** @type {Token[]} */ const shadows = [];
  /** @type {Token[]} */ const lengths = [];
  /** @type {Token[]} */ const radii = [];
  /** @type {Token[]} */ const timing = [];
  /** @type {string[]} */ const other = [];
  for (const [name, value] of decls) {
    const note = notes.get(name);
    if (value.startsWith('color-mix(')) {
      const v = Object.fromEntries(
        VARIANTS.map((variant) => [variant, evaluateColourMix(value, vars[variant] ?? {})]),
      );
      if (v.light === null) throw new Error(`base.css: cannot work out ${name}: ${value}`);
      colours.push({
        name: tokenName(name),
        value: v,
        usage: `App: ${DERIVED_USAGE[name] ?? note ?? 'derived'} Derived: ${value}.`,
      });
    } else if (value.includes('color-mix(')) {
      const v = Object.fromEntries(
        VARIANTS.map((variant) => [
          variant,
          evaluateInside((variant === 'dark' && dark[name]) || value, vars[variant] ?? {}),
        ]),
      );
      if (v.light === null) throw new Error(`base.css: cannot work out ${name}: ${value}`);
      shadows.push({
        name: tokenName(name),
        value: v,
        usage: `App: ${SHADOW_USAGE[name] ?? note ?? 'a shadow'} Derived: ${value}.`,
      });
    } else if (/^--pm-radius/.test(name)) {
      radii.push({ name: tokenName(name), value: toPx(value), usage: radiusUsage(name, note) });
    } else if (/^-?[\d.]+(rem|px|em)$/.test(value)) {
      lengths.push({ name: tokenName(name), value: toPx(value), usage: lengthUsage(name, note) });
    } else if (/^[\d.]+ms$|^cubic-bezier\(/.test(value)) {
      timing.push({ name: tokenName(name), value, usage: timingUsage(name) ?? 'App: timing.' });
    } else {
      other.push(name);
    }
  }
  if (other.length) throw new Error(`base.css: no family for ${other.join(', ')}`);
  return { colours, shadows, lengths, radii, timing };
}

/** @type {Record<string, string>} */
const SHADOW_USAGE = {
  '--pm-shadow': 'The palette and the other overlays that float over the page.',
  '--pm-ring': "A focused field's ring (quick capture).",
  '--pm-shadow-1': 'A button (.btn) at rest; heavier in dark.',
};

/** @param {string} name @param {string | undefined} note */
function radiusUsage(name, note) {
  /** @type {string | undefined} */
  const where = /** @type {Record<string, string>} */ ({
    '--pm-radius': 'Every control and surface in the app',
    '--pm-radius-sm': 'Small controls',
    '--pm-radius-lg': 'Cards and menus',
    '--pm-radius-xl': 'Dialogs',
    '--pm-radius-sheet': "The phone's sheets",
  })[name];
  return `App: ${where ?? note ?? 'a corner'}. The app is square-cornered: every radius is 0.`;
}

/** @param {string} name @param {string | undefined} note */
function lengthUsage(name, note) {
  /** @type {string | undefined} */
  const where = /** @type {Record<string, string>} */ ({
    '--status-bar-height': "The note's status bar; toasts float above it (A505).",
    '--pm-control': 'The height of a button or field.',
    '--pm-control-sm': 'The height of a small button or field.',
    '--pm-hit': 'The touch size on phones: 44 px (A183).',
    '--pm-bar': 'The height of a bar: the app bar, a pinned title bar.',
  })[name];
  return `App: ${where ?? note ?? 'a length'}`;
}

/** @param {string} name @returns {string | undefined} */
function timingUsage(name) {
  return /** @type {Record<string, string>} */ ({
    '--pm-ease': 'App: the easing for every transition.',
    '--pm-fast': 'App: a hover, a press, a tooltip.',
    '--pm-medium': 'App: a panel or a sheet opening.',
  })[name];
}

/** type.css: the scale's steps, weights and leadings as tokens, the roles as type styles. */
function appType() {
  const css = read(SOURCES.appType);
  const decls = customProperties(blocks(css, ':root').split('@media')[0] ?? '');
  const all = Object.fromEntries(decls);
  const notes = propertyComments(css);
  /** @type {Token[]} */ const scale = [];
  /** @type {Token[]} */ const weights = [];
  /** @type {Token[]} */ const leadings = [];
  for (const [name, value] of decls) {
    if (/^--pm-text-\w+$/.test(name) && /^[\d.]+rem$/.test(value)) {
      scale.push({ name: tokenName(name), value: toPx(value), usage: scaleUsage(name, decls) });
    } else if (/^--pm-weight-(regular|medium|semibold|bold)$/.test(name)) {
      weights.push({ name: tokenName(name), value, usage: `App: the ${name.slice(12)} weight.` });
    } else if (/^--pm-leading-(none|tight|snug|relaxed)$/.test(name)) {
      leadings.push({
        name: tokenName(name),
        value,
        usage: `App: a ${name.slice(13)} line height.`,
      });
    }
  }
  /** @param {string | undefined} value */
  const resolve = (value) => {
    for (let i = 0; i < 8; i += 1) {
      const v = /^var\((--[\w-]+)\)$/.exec(value ?? '');
      if (!v) break;
      value = all[String(v[1])];
    }
    return value;
  };
  // The roles, in type.css's order: `--pm-text-<role>` names a role when it is a var() alias.
  /** @type {TypeStyle[]} */
  const roles = [];
  for (const [name, value] of decls) {
    const role = /^--pm-text-([\w-]+)$/.exec(name)?.[1];
    if (!role || !value.startsWith('var(')) continue;
    const size = resolve(value);
    if (!size || !/^[\d.]+rem$/.test(size)) continue;
    const weight = resolve(all[`--pm-weight-${role}`]) ?? '400';
    const leading = resolve(all[`--pm-leading-${role}`]);
    /** @type {TypeStyle} */
    const style = {
      name: `t-${role}`,
      fontSize: toPx(size),
      fontWeight: Number(weight),
      usage: (notes.get(name) ?? '').replace(/\.$/, '') + `. var(--pm-text-${role}) or .t-${role}.`,
    };
    if (leading && leading !== 'normal') style.lineHeight = Number(leading);
    roles.push(style);
  }
  return { scale, weights, leadings, roles };
}

/** @param {string} name @param {[string, string][]} decls */
function scaleUsage(name, decls) {
  const users = decls
    .filter(([, value]) => value === `var(${name})`)
    .map(([role]) => role.replace(/^--pm-text-/, ''));
  return `App: a step of the type scale.${users.length ? ` Roles: ${users.join(', ')}.` : ''}`;
}

/** The site's tokens, renamed `site-*`: light from :root, dark from the docs' dark theme. */
function siteTokens() {
  const css = read(SOURCES.siteTokens);
  const notes = sectionNotes(css);
  const light = customProperties(blocks(css, ':root'));
  const dark = Object.fromEntries(customProperties(blocks(css, ":root[data-theme='dark']")));
  /** @type {Token[]} */ const colours = [];
  /** @type {Token[]} */ const filters = [];
  for (const [name, value] of light) {
    const site = siteName(name);
    if (/^#[0-9a-f]{3,8}$/i.test(value)) {
      colours.push({
        name: site,
        value: dark[name] ? { light: value, dark: dark[name] } : value,
        usage: `Site, ${notes.get(name) ?? 'colour'}: ${name} in site/src/styles. Dark is the docs' dark theme; the brochure pages are light only.`,
      });
    } else {
      filters.push({ name: site, value, usage: `Site: ${notes.get(name) ?? name}.` });
    }
  }
  return { colours, filters };
}

/**
 * The `/* Heading *\/` above each group of declarations in tokens.css.
 * @param {string} css
 */
function sectionNotes(css) {
  /** @type {Map<string, string>} */
  const notes = new Map();
  let heading = '';
  for (const line of css.split('\n')) {
    const h = /^\s*\/\*\s*(.*?)\s*\*\/\s*$/.exec(line);
    if (h) heading = (h[1] ?? '').toLowerCase();
    const decl = /^\s*(--[\w-]+)\s*:/.exec(line);
    if (decl?.[1] && !notes.has(decl[1])) notes.set(decl[1], heading);
  }
  return notes;
}

/** @param {string} cssName */
export const siteName = (cssName) => cssName.replace(/^--pm-/, 'site-').replace(/^--/, 'site-');

/** The site's corner radii: each literal radius in site.css (and its splits), with selectors. */
function siteRadii() {
  const css = stripComments(SITE_BROCHURE_STYLES.map(read).join('\n'));
  /** @type {Map<string, string[]>} */
  const uses = new Map();
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = String(rule[1]).trim().replace(/\s+/g, ' ');
    const radius = /border-radius:\s*([^;]+);/.exec(String(rule[2]))?.[1]?.trim();
    if (!radius || radius.includes('var(')) continue;
    uses.set(radius, [...(uses.get(radius) ?? []), selector]);
  }
  /** @type {Token[]} */
  const tokens = [];
  for (const [value, selectors] of [...uses].sort((a, b) => parseFloat(a[0]) - parseFloat(b[0]))) {
    if (!/^[\d.]+(px|%)$/.test(value)) continue;
    tokens.push({
      name: `site-radius-${value.replace('%', 'pc')}`,
      value,
      usage: `Site: ${selectors.slice(0, 6).join('; ')}${selectors.length > 6 ? '…' : ''}.`.slice(
        0,
        1000,
      ),
    });
  }
  return tokens;
}

/** The logo's own colours (A402), read from the script that draws it. */
function brandColours() {
  const src = read(SOURCES.brand);
  /** @type {Token[]} */
  const tokens = [];
  for (const m of src.matchAll(
    /^\s*(light|dark|mono|inverse): \{ tile: '(#\w+)', fence: '(#\w+)', moss: '(#\w+)' \}/gm,
  )) {
    const [, variant, tile, fence, moss] = m;
    for (const [part, value] of [
      ['tile', tile],
      ['fence', fence],
      ['moss', moss],
    ]) {
      tokens.push({
        name: `brand-${variant}-${part}`,
        value: String(value).toLowerCase(),
        usage: `The Moss Pen mark, ${variant} version: its ${part}. The logo's own colour: it never follows the theme (A402).`,
      });
    }
  }
  if (tokens.length === 0) throw new Error(`${SOURCES.brand}: found no palette`);
  return tokens;
}

/** @returns {Token[]} */
function badgeColours() {
  return [
    ...Object.entries(/** @type {Record<string, string>} */ (NOTEBOOK_BADGE_COLOURS)).map(
      ([name, value]) => ({
        name: `badge-${name}`,
        value,
        usage: `A notebook badge's colour (${name}), the same in every theme and mode; white ink on it.`,
      }),
    ),
    ...Object.entries(/** @type {Record<string, string>} */ (NOTEBOOK_BADGE_INK)).map(
      ([name, value]) => ({
        name: `badge-ink-${name}`,
        value,
        usage: `A notebook badge's glyph: ${name === 'light' ? 'white, on the presets' : 'near-black, on a light custom colour'}.`,
      }),
    ),
  ];
}

function gitRef() {
  try {
    const sha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root })
      .toString()
      .trim();
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root })
      .toString()
      .trim();
    return `${branch}@${sha}`;
  } catch {
    return 'unknown';
  }
}

export function buildTokens() {
  const derived = appDerived();
  const type = appType();
  const site = siteTokens();
  const siteCss = stripComments(SITE_BROCHURE_STYLES.map(read).join('\n'));
  const siteBody = /body\s*\{[^}]*font-family:\s*([^;]+);/.exec(siteCss)?.[1];
  const siteMono = /font-family:\s*(ui-monospace[^;]+);/.exec(siteCss)?.[1];
  if (!siteBody || !siteMono) throw new Error(`${SITE_CSS}: no font families`);
  /** @param {string} stack */
  const family = (stack) => stack.replace(/\s+/g, ' ').trim();
  return {
    name: 'Penmoss',
    version: 1,
    color: {
      themes: [
        { id: 'light', name: 'Light' },
        { id: 'dark', name: 'Dark' },
      ],
      tokens: [
        ...appColours(),
        ...derived.colours,
        ...site.colours,
        ...brandColours(),
        ...badgeColours(),
      ],
    },
    type: {
      fonts: [],
      families: {
        sans: family(FONT_STACKS.sans),
        serif: family(FONT_STACKS.serif),
        humanist: family(FONT_STACKS.humanist),
        mono: family(FONT_STACKS.mono),
        site: family(siteBody),
        'site-mono': family(siteMono),
      },
      groups: [
        {
          name: 'App roles',
          family: 'sans',
          styles: type.roles,
        },
        {
          name: 'App scale',
          family: 'sans',
          styles: type.scale.map((t) => ({
            name: t.name,
            fontSize: String(t.value),
            fontWeight: 400,
            usage: t.usage,
          })),
        },
      ],
    },
    spacing: {
      note: 'The app sizes controls and bars from these; other spacing is written in rem beside each component (apps/web/src). The site writes its spacing in px per component (site.css).',
      tokens: [
        ...derived.lengths,
        {
          name: 'pm-editor-width',
          value: toPx(themeVariables(PENMOSS, 'light')['--pm-editor-width']),
          usage:
            "App: the note column's width in the Penmoss theme (52 rem, A500); 32–72 rem in a theme.",
        },
      ],
    },
    radius: {
      note: 'The app is square: every app radius is 0. The site is rounded, 4 to 20 px.',
      tokens: [...derived.radii, ...siteRadii()],
    },
    shadow: { tokens: derived.shadows },
    textSize: { tokens: type.scale },
    fontWeight: { tokens: type.weights },
    lineHeight: { tokens: type.leadings },
    timing: { tokens: derived.timing },
    filter: { tokens: site.filters },
    meta: {
      source: 'github',
      repo: 'htxryan/penmoss',
      ref: gitRef(),
      paths: {
        tokens: [SOURCES.themes, SOURCES.appBase, SOURCES.appType, SOURCES.siteTokens],
        styles: [SOURCES.appEntry, ...SOURCES.siteStyles],
        brand: [SOURCES.brand, 'docs/brand.md'],
      },
      generator: 'scripts/design-system.mjs (task design-system)',
    },
  };
}

/**
 * Every token in every family but type, in order.
 * @param {ReturnType<typeof buildTokens>} tokens
 * @returns {Token[]}
 */
export function familyTokens(tokens) {
  return Object.entries(tokens).flatMap(([key, value]) => {
    if (key === 'type' || key === 'meta') return [];
    const family = /** @type {Family} */ (value);
    return family.tokens ?? [];
  });
}
