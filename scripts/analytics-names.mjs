#!/usr/bin/env node
/**
 * Every name the Mac and web app records is in the analytics catalogue (`task lint`, PEN-137 ac15,
 * PEN-175, PEN-411), so none is dropped or built from data. `task lint:conventions` does the same
 * for Android, against the same file (apps/android/contract/analytics-catalogue-v1.json, written
 * from `@penmoss/analytics`). In the page, the shared components and the editor:
 *
 *   - every `data-event` id: a literal, or the literals an expression picks between; and, for
 *     controls built with DOM calls (the editor's widgets), `setAttribute('data-event', …)`,
 *     `dataset['event'] = …`, an attribute object's `'data-event'` and a spec's `event: '…'`;
 *   - every dialog `useTrackedDialog` names;
 *   - no retired id is written, and no comment turns `penmoss/tracked-control` off;
 *   - every catalogued setting has a recorder: a `setSetting`, `recordSetting` or
 *     `record('setting', …)` in the page, or a `recordSetting` in the Mac's main process.
 *
 * The commands and the screens are lists in the app's code, so a unit test checks those, and that
 * each click is a dotted id (apps/web/test/unit/analytics-catalogue.test.ts).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { DISPLAY_SETTING_KEYS } from '../packages/core/src/settings/display.ts';

/** @typedef {{ name: string, where: string }} Use */
/** @typedef {{ click: string[], dialog: string[], setting: string[] }} Catalogue */

const EDITOR = 'packages/editor/src';
const PAGE = ['apps/web/src', 'packages/ui/src', EDITOR];
const MAIN = 'apps/desktop/src';

/**
 * Catalogued settings the Mac has no control for, each with why. Android records them; nothing
 * on the Mac can change them, so nothing records them there.
 *
 * @type {Readonly<Record<string, string>>}
 */
const NOT_ON_THE_MAC = {
  'sidebar.journal': 'the phone’s Journal shortcut on Home; the Mac’s sidebar has its own ways',
  'sidebar.capture': 'the phone’s Capture shortcut on Home; the Mac has the menu bar and hotkey',
  'quickAccess.inDrawer': 'whether Android’s drawer lists Quick Access notes; the Mac has none',
  'git.wifiOnly': 'Android’s Sync Only on Wi-Fi; a Mac syncs on any network',
  'pictures.fromWeb': 'Android’s Load Pictures from the Web; the Mac always loads them',
  'home.dadJokes': 'retired for the Dad Jokes plugin (PEN-389), read once to keep jokes off',
};

/** The settings the Mac's main process writes, and so records, itself (setting-events.ts). */
const MAIN_SETTINGS = [
  'capture.hotkey',
  'git.pullEvery',
  'git.pushAfter',
  'git.signCommits',
  'meaning.enabled',
  'menuBar.icon',
  'titleBar.compact',
  'updates.auto',
  'updates.channel',
];

/** Functions that make a family of setting keys, and the keys they make. */
const KEY_FAMILIES = new Map([['sidebarSetting', DISPLAY_SETTING_KEYS]]);

/**
 * @param {string} dir
 * @returns {string[]}
 */
function sources(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/**
 * @param {string} path
 * @param {string} text
 */
const parse = (path, text) =>
  ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/**
 * @param {ts.Node} node
 * @param {(node: ts.Node) => void} each
 */
function walk(node, each) {
  each(node);
  ts.forEachChild(node, (child) => walk(child, each));
}

/**
 * Every string literal an expression may come to (`a ? 'x.on' : 'x.off'`, `'x' ?? 'y'`).
 *
 * @param {ts.Node} node
 * @returns {string[]}
 */
function literals(node) {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    return literals(node.expression);
  }
  if (ts.isConditionalExpression(node)) {
    return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) return [...literals(node.left), ...literals(node.right)];
  return [];
}

/**
 * Whether `node` is `<x>.dataset['event']` or `<x>.dataset.event`.
 *
 * @param {ts.Node} node
 */
function isDatasetEvent(node) {
  const event = ts.isElementAccessExpression(node)
    ? ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'event'
    : ts.isPropertyAccessExpression(node) && node.name.text === 'event';
  if (!event) return false;
  const { expression } = /** @type {ts.PropertyAccessExpression} */ (node);
  return ts.isPropertyAccessExpression(expression) && expression.name.text === 'dataset';
}

/**
 * The ids and dialog names one file writes, and any id set through the DOM that is neither a
 * literal nor a spec's field (`action.event`, in the editor), which this could not check.
 *
 * @param {string} path
 * @param {string} text
 * @param {boolean} [editor]
 * @returns {{ events: Use[], dialogs: Use[], unresolved: string[] }}
 */
export function namesIn(path, text, editor = false) {
  /** @type {Use[]} */
  const events = [];
  /** @type {Use[]} */
  const dialogs = [];
  /** @type {string[]} */
  const unresolved = [];
  const file = parse(path, text);
  /** @param {ts.Node} node */
  const where = (node) =>
    `${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;
  /**
   * @param {ts.Node} value
   * @param {ts.Node} at
   */
  const add = (value, at) => {
    const names = literals(value);
    for (const name of names) events.push({ name, where: where(at) });
    const field = ts.isPropertyAccessExpression(value) && value.name.text === 'event';
    if (names.length === 0 && !(editor && field)) {
      unresolved.push(`${value.getText(file)} (${where(at)})`);
    }
  };
  walk(file, (node) => {
    if (ts.isJsxAttribute(node) && node.name.getText(file) === 'data-event' && node.initializer) {
      const value = ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer;
      for (const name of value ? literals(value) : []) events.push({ name, where: where(node) });
    }
    if (ts.isCallExpression(node)) {
      const [first, second] = node.arguments;
      if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'setAttribute' &&
        first &&
        second &&
        ts.isStringLiteralLike(first) &&
        first.text === 'data-event'
      ) {
        add(second, node);
      }
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'useTrackedDialog' &&
        first
      ) {
        for (const name of literals(first)) dialogs.push({ name, where: where(node) });
      }
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isDatasetEvent(node.left)
    ) {
      add(node.right, node);
    }
    if (ts.isPropertyAssignment(node) && !ts.isComputedPropertyName(node.name)) {
      const name = node.name.getText(file).replace(/^['"]|['"]$/g, '');
      if (name === 'data-event') add(node.initializer, node);
      // An id given as a field: an editor spec's, a first-run choice's (`Options` items) or a
      // note bar button's (PEN-175).
      else if (name === 'event' && ts.isStringLiteralLike(node.initializer)) {
        events.push({ name: node.initializer.text, where: where(node) });
      }
    }
  });
  return { events, dialogs, unresolved };
}

/**
 * The lines that turn `penmoss/tracked-control` off, by naming it or by naming no rule (which
 * turns every rule off): a control says why it isn't tracked with `data-untracked` instead.
 *
 * @param {string} text
 * @returns {number[]}
 */
export function trackedControlOff(text) {
  const off =
    /eslint-disable(?:-next-line|-line)?(?:\s*\*\/|\s*$|\s+--|[^\n]*penmoss\/tracked-control)/;
  return text.split('\n').flatMap((line, index) => (off.test(line) ? [index + 1] : []));
}

/**
 * A call's name: `f(…)`, `a.f(…)` and `a.f?.(…)` are all `f`.
 *
 * @param {ts.CallExpression} node
 */
function calleeName(node) {
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
}

/**
 * The argument that names the setting a call records, or null when it records none.
 *
 * @param {ts.CallExpression} node
 * @param {readonly string[]} recorders
 */
function settingArgument(node, recorders) {
  const name = calleeName(node);
  const [first, second] = node.arguments;
  if (name !== null && recorders.includes(name)) return first ?? null;
  const setting =
    name === 'record' && first && ts.isStringLiteralLike(first) && first.text === 'setting';
  return setting ? (second ?? null) : null;
}

/**
 * A shortcut's key (`keys.<command id>`) is recorded as one name, as `recordSetting` does.
 *
 * @param {string} key
 */
const nameOfKey = (key) => (key.startsWith('keys.') ? 'shortcuts.custom' : key);

/**
 * The setting names an expression may come to: a literal; a constant or a union of them, from
 * its type; a family's keys; or, for a template (`privacy.limits.${key}`, `${BINDING_PREFIX}${id}`),
 * every catalogued name its fixed start begins. None when it cannot say (a key passed along).
 *
 * @param {ts.Expression} node
 * @param {ts.TypeChecker} checker
 * @param {readonly string[]} known
 * @returns {string[]}
 */
function settingNamesOf(node, checker, known) {
  if (ts.isStringLiteralLike(node)) return [nameOfKey(node.text)];
  if (ts.isCallExpression(node)) {
    const family = KEY_FAMILIES.get(calleeName(node) ?? '');
    if (family) return family.map(nameOfKey);
  }
  if (ts.isTemplateExpression(node)) {
    let start = node.head.text;
    for (const span of node.templateSpans) {
      const type = checker.getTypeAtLocation(span.expression);
      if (!type.isStringLiteral()) break;
      start += type.value + span.literal.text;
    }
    if (start.startsWith('keys.')) return ['shortcuts.custom'];
    return start ? known.filter((name) => name.startsWith(start)) : [];
  }
  const type = checker.getTypeAtLocation(node);
  const parts = type.isUnion() ? type.types : [type];
  return parts.every((part) => part.isStringLiteral())
    ? parts.map((part) => nameOfKey(part.value))
    : [];
}

/**
 * The settings the page records, typed with the page's own tsconfig so a constant's value is known.
 *
 * @param {string} root
 * @param {readonly string[]} known
 * @returns {Set<string>}
 */
function pageSettings(root, known) {
  const web = join(root, 'apps/web');
  const files = ['apps/web/src', 'packages/ui/src']
    .flatMap((dir) => sources(join(root, dir)))
    .filter((path) =>
      /setSetting\(|recordSetting\(|record\(\s*'setting'/.test(readFileSync(path, 'utf8')),
    );
  const config = ts.readConfigFile(join(web, 'tsconfig.json'), (path) => ts.sys.readFile(path));
  const { options } = ts.parseJsonConfigFileContent(config.config, ts.sys, web);
  const program = ts.createProgram(files, { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const found = new Set(/** @type {string[]} */ ([]));
  for (const path of files) {
    const file = program.getSourceFile(path);
    if (!file) continue;
    walk(file, (node) => {
      if (!ts.isCallExpression(node)) return;
      const argument = settingArgument(node, ['setSetting', 'recordSetting']);
      if (!argument) return;
      for (const name of settingNamesOf(argument, checker, known)) found.add(name);
    });
  }
  return found;
}

/**
 * The settings the Mac's main process records itself: the literal name of each call.
 *
 * @param {string} root
 * @returns {Set<string>}
 */
function mainSettings(root) {
  const found = new Set(/** @type {string[]} */ ([]));
  for (const path of sources(join(root, MAIN))) {
    walk(parse(path, readFileSync(path, 'utf8')), (node) => {
      if (!ts.isCallExpression(node)) return;
      const argument = settingArgument(node, ['recordSetting']);
      if (argument && ts.isStringLiteralLike(argument)) found.add(argument.text);
    });
  }
  return found;
}

/**
 * What is wrong with the settings recorded, given the catalogue's.
 *
 * @param {readonly string[]} known
 * @param {ReadonlySet<string>} page
 * @param {ReadonlySet<string>} main
 * @returns {string[]}
 */
export function settingProblems(known, page, main) {
  /** @param {string} name */
  const recorded = (name) => page.has(name) || main.has(name);
  return [
    ...known
      .filter((name) => !recorded(name) && !Object.hasOwn(NOT_ON_THE_MAC, name))
      .map((name) => `[settings] ${name} has no recorder, and isn't in NOT_ON_THE_MAC`),
    ...Object.keys(NOT_ON_THE_MAC)
      .filter((name) => !known.includes(name) || recorded(name))
      .map((name) => `[settings] stale NOT_ON_THE_MAC entry: ${name}`),
    ...MAIN_SETTINGS.filter((name) => !main.has(name)).map(
      (name) => `[settings] the main process no longer records ${name}`,
    ),
    ...[...main]
      .filter((name) => !MAIN_SETTINGS.includes(name) || !known.includes(name))
      .map((name) => `[settings] the main process records ${name}, not in MAIN_SETTINGS`),
  ];
}

/**
 * Every problem in the repository at `root`, each a line that says where.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function analyticsNameProblems(root) {
  const contract = join(root, 'apps/android/contract');
  /** @type {{ catalogue: Catalogue }} */
  const { catalogue } = JSON.parse(
    readFileSync(join(contract, 'analytics-catalogue-v1.json'), 'utf8'),
  );
  /** @type {{ retiredClickNames: string[] }} */
  const { retiredClickNames } = JSON.parse(
    readFileSync(join(contract, 'analytics-v1.json'), 'utf8'),
  );
  const clicks = new Set(catalogue.click);
  const dialogs = new Set(catalogue.dialog);
  const retired = new Set(retiredClickNames);
  const written = new Set(/** @type {string[]} */ ([]));
  /** @type {string[]} */
  const problems = [];
  for (const dir of PAGE) {
    for (const path of sources(join(root, dir))) {
      const rel = relative(root, path);
      const text = readFileSync(path, 'utf8');
      const names = namesIn(rel, text, dir === EDITOR);
      for (const { name, where } of names.events) {
        written.add(name);
        if (!clicks.has(name)) problems.push(`[clicks] ${where}: ${name} is not in the catalogue`);
      }
      for (const { name, where } of names.dialogs) {
        written.add(name);
        if (!dialogs.has(name)) {
          problems.push(`[dialogs] ${where}: ${name} is not in the catalogue`);
        }
      }
      for (const each of names.unresolved) problems.push(`[clicks] can't tell the id: ${each}`);
      for (const line of trackedControlOff(text)) {
        problems.push(`[tracked-control] ${rel}:${line}: say why with data-untracked instead`);
      }
      if (retiredClickNames.some((id) => text.includes(id))) {
        walk(parse(path, text), (node) => {
          if (ts.isStringLiteralLike(node) && retired.has(node.text)) {
            problems.push(`[retired-ids] ${rel}: writes the retired id ${node.text}`);
          }
        });
      }
    }
  }
  // Ids and a dialog known to be there, one of each way of writing them: the reading still works.
  for (const name of [
    'editor.callout.fold',
    'editor.code.copy',
    'editor.task.toggle',
    'editor.table.delete-table',
    'merge.submit',
    'mergePicker',
  ]) {
    if (!written.has(name)) problems.push(`[sanity] ${name} was not found in the source`);
  }
  problems.push(
    ...settingProblems(
      catalogue.setting,
      pageSettings(root, catalogue.setting),
      mainSettings(root),
    ),
  );
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const problems = analyticsNameProblems(fileURLToPath(new URL('..', import.meta.url)));
  if (problems.length > 0) {
    console.error(`Analytics names (${problems.length} problem(s)):\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log('Analytics names OK.');
}
