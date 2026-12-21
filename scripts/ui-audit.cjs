'use strict';
/* global document, window, getComputedStyle */
/**
 * The UI audit, which the web and relay end-to-end suites run on every screen, and which a
 * reviewer can run on any page in headless Playwright (a Playwright `Page` either way). It finds,
 * without judgement, the kinds of problem a person reviewing a screen found by eye on PEN-137:
 *
 * - `title-case`: a button, tab, menu item, heading, legend, summary, table heading, field label
 *   or dialog title not in the app's Title Case (`@penmoss/core/title-case`). Text a person can edit (a
 *   note's body, where a checklist item's label carries its words) is never checked, nor a
 *   person's words the app shows in a label of its own, marked `data-user-text` (a tag's name).
 * - `overflow`: something that sticks out of the box it sits in (a dialog, a fieldset, a group,
 *   a card with a border or its own background) by more than a pixel, or a page wider than its
 *   window.
 * - `unequal-choices`: two or three answers side by side in one row whose widths differ: the
 *   buttons of a dialog, or a set of toggles (`aria-pressed`) or radios. Tabs, steppers and a
 *   row's own actions aren't answers. The reviewer decides with the plan whether it matters.
 * - `collapsed`: a region that scrolls up and down squeezed to a sliver (under 120 px) with its
 *   content cut off, while the window has room under it: a list that shows a row or none
 *   (the Tags page on a phone, PEN-20).
 * - `touch-target`: on phone viewports (<= 500 px wide), primary interactive controls must be at
 *   least 44 px tall (and 44 px wide for icon/bar buttons), matching `touch.css` (A183, PEN-416).
 * - `bar-control`: a control inside a bar (`.tab-strip`, `.status-bar`, `.app-bar`, `[data-bar]`)
 *   fills the bar vertically with zero vertical margin and square corners (docs/ux-conventions.md).
 * - `type-role`: when `:root` defines `--pm-text-*` scale tokens, visible chrome text outside note
 *   content and previews must use a size from the type scale (`type.css`, A1561, PEN-416).
 *
 * Content inside something that scrolls sideways (a phone's strip of Settings sections) is never
 * overflow: it is there to be scrolled to.
 *
 * Usage in a Playwright test:
 *
 *   const { createRequire } = require('node:module') // or import it in an ESM spec
 *   const { auditTo } = createRequire(import.meta.url)(`${root}/scripts/ui-audit.cjs`)
 *   await auditTo(page, `${outDir}/audit.json`) // writes its findings as JSON where you say
 */
const { writeFileSync, mkdirSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { pathToFileURL } = require('node:url');

let titleCasePromise = null;
function loadTitleCase() {
  if (!titleCasePromise) {
    const file = join(__dirname, '..', 'packages', 'core', 'src', 'ui-data', 'title-case.ts');
    titleCasePromise = import(pathToFileURL(file).href);
  }
  return titleCasePromise;
}

/** What Title Case applies to: the app's titles and clickable labels. */
const TITLED = [
  'button',
  '[role=button]',
  '[role=tab]',
  '[role=menuitem]',
  '[role=menuitemcheckbox]',
  '[role=menuitemradio]',
  'h1',
  'h2',
  'h3',
  'h4',
  'legend',
  'summary',
  'th',
  'label',
  'nav a',
  '[role=dialog] h1, [role=dialog] h2, [role=dialog] h3',
  '[role=alertdialog] h1, [role=alertdialog] h2, [role=alertdialog] h3',
].join(', ');

/** Runs in the page: collects labels, boxes that overflow, and rows of unequal buttons. */
/* c8 ignore start */
function collect(selector) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
  };
  const name = (el) => {
    const id = el.getAttribute('data-testid') || el.getAttribute('data-setting') || el.id;
    const label = (el.getAttribute('aria-label') || el.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    const role = el.getAttribute('role');
    return `${el.tagName.toLowerCase()}${role ? `[role=${role}]` : ''}${id ? `#${id}` : ''}${label ? ` "${label}"` : ''}`;
  };
  // The text a person reads as the label: the element's own first line as laid out (so a hint
  // under a title isn't read with it), without what a nested control (a switch inside a label, a
  // badge) adds. Those are hidden while the line is read, then shown again.
  const ownText = (el) => {
    const hidden = [
      ...el.querySelectorAll(
        'input, select, textarea, [role=switch], [aria-hidden=true], .badge, kbd, code, svg, [data-user-text]',
      ),
    ].map((n) => [n, n.style.display]);
    for (const [n] of hidden) n.style.display = 'none';
    const text = (el.innerText ?? el.textContent ?? '').split('\n').find((line) => line.trim());
    for (const [n, display] of hidden) n.style.display = display;
    return (text ?? '').replace(/\s+/g, ' ').trim();
  };
  const labels = [];
  for (const el of document.querySelectorAll(selector)) {
    // What a person wrote (a note's text, a checklist item's label) is theirs, not the app's.
    if (!visible(el) || el.closest('[contenteditable="true"]')) continue;
    const text = ownText(el);
    if (text) labels.push({ text, where: name(el) });
  }

  const isBox = (el) => {
    if (el === document.body || el === document.documentElement) return false;
    const tag = el.tagName.toLowerCase();
    if (['dialog', 'fieldset'].includes(tag)) return true;
    const role = el.getAttribute('role');
    if (['dialog', 'alertdialog', 'group', 'region'].includes(role)) return true;
    const s = getComputedStyle(el);
    const border = ['Top', 'Right', 'Bottom', 'Left'].some(
      (side) =>
        parseFloat(s[`border${side}Width`]) > 0 &&
        s[`border${side}Style`] !== 'none' &&
        !/rgba\(.*,\s*0\)$/.test(s[`border${side}Color`]),
    );
    const parentBg = el.parentElement ? getComputedStyle(el.parentElement).backgroundColor : '';
    const ownBg =
      s.backgroundColor &&
      !/rgba\(.*,\s*0\)$/.test(s.backgroundColor) &&
      s.backgroundColor !== 'transparent' &&
      s.backgroundColor !== parentBg;
    return border || (ownBg && parseFloat(s.borderTopLeftRadius) > 0);
  };
  const scrolls = (el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX);
  const ellipsises = (el) => {
    const s = getComputedStyle(el);
    return /(hidden|clip)/.test(s.overflowX) && s.textOverflow === 'ellipsis';
  };
  const inScroller = (el) => {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement)
      if (scrolls(a) || ellipsises(a)) return true;
    return false;
  };
  const overflow = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el) || getComputedStyle(el).position === 'fixed') continue;
    let box = el.parentElement;
    while (box && !isBox(box)) box = box.parentElement;
    if (!box || scrolls(box) || ellipsises(box) || inScroller(el)) continue;
    const r = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const out = Math.max(b.left - r.left, r.right - b.right);
    if (out > 1.5) {
      // One finding per box: its widest offender.
      const key = name(box);
      const prev = overflow.find((o) => o.box === key);
      if (prev && prev.by >= out) continue;
      if (prev) overflow.splice(overflow.indexOf(prev), 1);
      overflow.push({ where: name(el), box: key, by: Math.round(out) });
    }
  }
  const pageWider = document.documentElement.scrollWidth - window.innerWidth;
  const noteMain = document.querySelector('.note-main');
  const mainWider = noteMain ? noteMain.scrollWidth - noteMain.clientWidth : 0;

  const collapsed = [];
  for (const el of document.querySelectorAll('body *')) {
    const s = getComputedStyle(el);
    if (!/(auto|scroll)/.test(s.overflowY) || s.display === 'none' || s.visibility === 'hidden')
      continue;
    // Its height may be none at all: only its width says it is laid out.
    const r = el.getBoundingClientRect();
    if (r.width < 1) continue;
    const cut = el.scrollHeight - el.clientHeight;
    if (el.clientHeight < 120 && cut > 40 && window.innerHeight - r.bottom > 120)
      collapsed.push({ where: name(el), height: Math.round(el.clientHeight), cut });
  }

  const rows = [];
  const parents = new Set(
    [...document.querySelectorAll('button, [role=button]')]
      .filter(visible)
      .map((b) => b.parentElement),
  );
  for (const parent of parents) {
    if (!parent) continue;
    const buttons = [...parent.children].filter(
      (c) => visible(c) && (c.tagName === 'BUTTON' || c.getAttribute('role') === 'button'),
    );
    if (buttons.length < 2 || buttons.length > 3) continue;
    // Answers: a dialog's buttons, or a set of toggles or radios.
    const answers =
      parent.closest('dialog, [role=dialog], [role=alertdialog], [role=radiogroup]') ||
      buttons.every((b) => b.hasAttribute('aria-pressed') || b.getAttribute('role') === 'radio');
    if (!answers) continue;
    const rects = buttons.map((b) => b.getBoundingClientRect());
    if (rects.some((r) => Math.abs(r.top - rects[0].top) > 4)) continue;
    const widths = rects.map((r) => Math.round(r.width));
    const spread = Math.max(...widths) - Math.min(...widths);
    if (spread > 4 && spread / Math.max(...widths) > 0.05)
      rows.push({ buttons: buttons.map(name), widths });
  }

  // Phone touch targets (A183, PEN-416): primary touch controls >= 44 px on phone widths.
  const touchTargets = [];
  if (window.innerWidth <= 500) {
    const TOUCH_SELECTOR = [
      '.app-bar button',
      '.btn',
      '.icon-btn',
      '.kb-key-btn',
      '.settings-nav a',
      '.sb-item',
      '.menu-item',
      '.back-link',
      '[data-touch-target]',
    ].join(', ');
    const DENSE_SELECTOR = [
      '[contenteditable="true"]',
      '.row-actions',
      '.period-nav',
      '.history-half',
      '.tag-more',
      '.tags-more-cell',
      '.symbol-row',
      '.ai-tokens',
      '.sync-dot',
      '.pm-select-sm',
      '[data-dense-target]',
    ].join(', ');
    // When a modal dialog is open, only inspect controls inside the topmost visible dialog (elements
    // beneath the dialog backdrop are inert). Also skip off-viewport controls (e.g. closed drawers).
    const openDialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
    const touchRoot = openDialogs.at(-1) ?? document;
    for (const el of touchRoot.querySelectorAll(TOUCH_SELECTOR)) {
      if (!visible(el) || el.closest('[inert]') || el.closest(DENSE_SELECTOR)) continue;
      const r = el.getBoundingClientRect();
      if (
        r.right <= 0 ||
        r.left >= window.innerWidth ||
        r.bottom <= 0 ||
        r.top >= window.innerHeight
      )
        continue;
      const square = el.matches('.icon-btn, .app-bar button, .kb-key-btn, [data-touch-target]');
      const minW = square ? 43.5 : 32;
      if (r.width < minW || r.height < 43.5) {
        touchTargets.push({
          where: name(el),
          width: Math.round(r.width),
          height: Math.round(r.height),
        });
      }
    }
  }

  // Bar controls fill their bar vertically with no vertical margin or corner radius (ux-conventions.md).
  const barControls = [];
  const BAR_SELECTOR = '[data-bar], .tab-strip, .status-bar';
  const BAR_CONTROL_SKIP =
    '.badge-preview-strip, .theme-preview, [role=menu], [role=listbox], .sync-dot, [data-bar-pill]';
  for (const bar of document.querySelectorAll(BAR_SELECTOR)) {
    if (!visible(bar) || bar.closest('.badge-preview-strip, .theme-preview')) continue;
    for (const ctrl of bar.querySelectorAll('button, [role=tab], [role=button], a')) {
      if (!visible(ctrl) || ctrl.closest(BAR_CONTROL_SKIP)) continue;
      if (ctrl.closest(BAR_SELECTOR) !== bar) continue;
      // Tabs sit inside `.tab-list` (whose top padding is A1631's strip gap); other controls fill the bar.
      const host = ctrl.getAttribute('role') === 'tab' ? (ctrl.closest('.tab-list') ?? bar) : bar;
      const hr = host.getBoundingClientRect();
      const hs = getComputedStyle(host);
      const topEdge =
        hr.top + (parseFloat(hs.borderTopWidth) || 0) + (parseFloat(hs.paddingTop) || 0);
      const bottomEdge =
        hr.bottom - (parseFloat(hs.borderBottomWidth) || 0) - (parseFloat(hs.paddingBottom) || 0);
      const innerH = bottomEdge - topEdge;
      if (innerH < 16) continue;
      const cr = ctrl.getBoundingClientRect();
      const cs = getComputedStyle(ctrl);
      const mt = parseFloat(cs.marginTop) || 0;
      const mb = parseFloat(cs.marginBottom) || 0;
      const radii = [
        parseFloat(cs.borderTopLeftRadius) || 0,
        parseFloat(cs.borderTopRightRadius) || 0,
        parseFloat(cs.borderBottomRightRadius) || 0,
        parseFloat(cs.borderBottomLeftRadius) || 0,
      ];
      const gapTop = Math.abs(cr.top - topEdge);
      const gapBottom = Math.abs(bottomEdge - cr.bottom);
      if (gapTop > 2.5 || gapBottom > 2.5 || mt > 0.5 || mb > 0.5 || Math.max(...radii) > 0.5) {
        barControls.push({
          where: name(ctrl),
          bar: name(bar),
          height: Math.round(cr.height),
          barHeight: Math.round(innerH),
          radius: Math.round(Math.max(...radii)),
        });
      }
    }
  }

  // Chrome text sizes come from --pm-text-* type roles only (A1561, PEN-416).
  const typeRoles = [];
  const rootStyle = getComputedStyle(document.documentElement);
  const scaleTokens = [
    '--pm-text-2xs',
    '--pm-text-xs',
    '--pm-text-sm',
    '--pm-text-md',
    '--pm-text-lg',
    '--pm-text-xl',
    '--pm-text-2xl',
    '--pm-text-3xl',
    '--pm-text-4xl',
    '--pm-text-5xl',
  ];
  const rootPx = parseFloat(rootStyle.fontSize) || 16;
  const allowedSizes = [];
  for (const token of scaleTokens) {
    const raw = rootStyle.getPropertyValue(token).trim();
    if (!raw) continue;
    if (raw.endsWith('rem')) allowedSizes.push(parseFloat(raw) * rootPx);
    else if (raw.endsWith('px')) allowedSizes.push(parseFloat(raw));
  }
  if (allowedSizes.length > 0) {
    const SKIP_TYPE = [
      '[contenteditable="true"]',
      '.note-body',
      '.doc-title',
      '.ProseMirror',
      '.cm-editor',
      '.theme-preview',
      '.note-preview',
      '.pm-badge',
      '.badge-icon',
      '.badge-preview',
      '.sr-only',
      'svg',
      'canvas',
      'code',
      'kbd',
      'pre',
      '[data-user-text]',
      '[aria-hidden="true"]',
    ].join(', ');
    const seenSize = new Set();
    for (const el of document.querySelectorAll(
      'h1, h2, h3, h4, p, button, label, a, th, td, legend, summary, dt, dd',
    )) {
      if (!visible(el) || el.closest(SKIP_TYPE)) continue;
      const hasOwnText = [...el.childNodes].some(
        (n) => n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0,
      );
      if (!hasOwnText) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (!Number.isFinite(fs) || fs <= 0) continue;
      const ok = allowedSizes.some((allowed) => Math.abs(fs - allowed) <= 0.75);
      if (!ok) {
        const key = `${name(el)}@${fs.toFixed(1)}`;
        if (!seenSize.has(key)) {
          seenSize.add(key);
          typeRoles.push({ where: name(el), size: Number(fs.toFixed(1)) });
        }
      }
    }
  }

  return {
    labels,
    overflow,
    pageWider,
    mainWider,
    rows,
    collapsed,
    touchTargets,
    barControls,
    typeRoles,
  };
}
/* c8 ignore stop */

/** Audits the page as it is now; returns the findings, worst first. */
async function audit(page) {
  const found = await page.evaluate(collect, TITLED);
  const findings = [];
  for (const o of found.overflow)
    findings.push({
      kind: 'overflow',
      where: o.where,
      detail: `sticks out of ${o.box} by ${o.by} px`,
    });
  if (found.pageWider > 1)
    findings.push({
      kind: 'overflow',
      where: 'the page',
      detail: `is ${found.pageWider} px wider than the window (sideways scrolling)`,
    });
  if (found.mainWider > 1)
    findings.push({
      kind: 'overflow',
      where: 'main.note-main',
      detail: `scrolls sideways by ${found.mainWider} px`,
    });
  for (const c of found.collapsed)
    findings.push({
      kind: 'collapsed',
      where: c.where,
      detail: `scrolls in ${c.height} px with ${c.cut} px of content cut off and room below it`,
    });
  const { auditTitleCase } = await loadTitleCase();
  const titled = new Set();
  for (const l of found.labels) {
    const problem = auditTitleCase(l.text);
    if (!problem || titled.has(problem.text)) continue;
    titled.add(problem.text);
    findings.push({
      kind: 'title-case',
      where: l.where,
      detail: `"${problem.text}" should read "${problem.suggestion}"`,
    });
  }
  for (const r of found.rows)
    findings.push({
      kind: 'unequal-choices',
      where: r.buttons.join(' | '),
      detail: `buttons side by side with widths ${r.widths.join(' / ')} px`,
    });
  for (const t of found.touchTargets ?? [])
    findings.push({
      kind: 'touch-target',
      where: t.where,
      detail: `is ${t.width}×${t.height} px on a phone viewport (minimum 44×44 px)`,
    });
  for (const b of found.barControls ?? [])
    findings.push({
      kind: 'bar-control',
      where: b.where,
      detail: `does not fill ${b.bar} flush (${b.height}/${b.barHeight} px, radius ${b.radius} px)`,
    });
  for (const tr of found.typeRoles ?? [])
    findings.push({
      kind: 'type-role',
      where: tr.where,
      detail: `uses off-scale font size ${tr.size} px (must come from --pm-text-* roles)`,
    });
  return { url: page.url(), viewport: page.viewportSize(), findings };
}

/** Audits the page and writes the result as JSON beside the screenshot. */
async function auditTo(page, file) {
  const result = await audit(page);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

module.exports = { audit, auditTo, collect, TITLED };
