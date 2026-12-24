#!/usr/bin/env node
/**
 * Android Kotlin source convention checks (`task lint:conventions`, PEN-412 / T10).
 *
 * Replaces the six JUnit source-scanning tests that previously walked `apps/android/` on every
 * Gradle test run:
 *   1. Tracked controls, dialogs, dialog text fields, retired click IDs, and recorded settings
 *      (ported 1:1 from `ControlScan.kt` + `TrackedControlsTest.kt`).
 *   2. Dialog Title Case on `PenmossDialog`/`AlertDialog` titles (`DialogTitleCaseTest.kt`), using
 *      core's `titleCaseProblem`.
 *   3. Text roles only — no literal `.sp`/`.em` sizes or raw `MaterialTheme.typography`
 *      (`TextRolesTest.kt`).
 *   4. No raw `androidx.compose.material3.OutlinedTextField` outside `Fields.kt`
 *      (`FieldColoursTest.kt`).
 *   5. No raw `AlertDialog`/`BasicAlertDialog` outside `PenmossDialog.kt` (`PenmossDialogTest.kt`).
 *      Nor a bottom sheet or a calendar that doesn't scroll (A2058): on a phone on its side its last
 *      item was out of reach.
 *   6. Never decode or parse Yjs in Kotlin (`NoYjsInKotlinTest.kt`, A11).
 *
 * And its own rules: `attempt {}` over `runCatching` in suspending code, no notebook engine
 * calls in composables (docs/android.md, One model per screen), no routes of the retired server, and
 * no regex flag Android refuses.
 *
 * Runs on Linux and macOS in ~200 ms with Node alone (no JVM / Android SDK required).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { titleCaseProblem } from '../packages/core/src/ui-data/title-case.ts';

const CODE = 0;
const STRING = 1;
const COMMENT = 2;

const QUALIFIED = '(?<![\\w.])(?:[a-z][a-z0-9_]*\\.)*';
const CONTROLS = new RegExp(
  `${QUALIFIED}(Button|TextButton|IconButton|OutlinedButton|FilledTonalButton|FilledIconButton|FilledTonalIconButton|` +
    `OutlinedIconButton|ElevatedButton|IconToggleButton|FloatingActionButton|SmallFloatingActionButton|` +
    `LargeFloatingActionButton|ExtendedFloatingActionButton|Switch|Checkbox|TriStateCheckbox|RadioButton|SegmentedButton|` +
    `Tab|LeadingIconTab|DropdownMenuItem|FilterChip|ElevatedFilterChip|AssistChip|ElevatedAssistChip|InputChip|` +
    `SuggestionChip|ElevatedSuggestionChip|NavigationBarItem|NavigationDrawerItem|NavigationRailItem|` +
    `TipIconButton)\\s*\\(`,
  'g',
);
const CLICKABLE_CONTAINERS = new RegExp(
  `${QUALIFIED}(Card|ElevatedCard|OutlinedCard|Surface)\\s*\\(`,
  'g',
);
const MODIFIERS = /\.(clickable|combinedClickable|toggleable|triStateToggleable|selectable)\b/g;
const DIALOGS = new RegExp(
  `${QUALIFIED}(AlertDialog|BasicAlertDialog|PenmossDialog|Dialog|ModalBottomSheet|DatePickerDialog|TimePickerDialog)\\s*\\(`,
  'g',
);
const TITLE_DIALOGS = new RegExp(
  `${QUALIFIED}(AlertDialog|BasicAlertDialog|PenmossDialog)\\s*\\(`,
  'g',
);
const RAW_ALERT_DIALOGS = new RegExp(`${QUALIFIED}(AlertDialog|BasicAlertDialog)\\s*\\(`, 'g');
const OPENED = new RegExp(`${QUALIFIED}(ModalBottomSheet|DatePicker)\\s*\\(`, 'g');
const SCROLLS = /scroll|\bLazy[A-Z]|\bSheetBody\b/i;
const TEXT_FIELDS = new RegExp(
  `${QUALIFIED}(OutlinedTextField|TextField|BasicTextField)\\s*\\(`,
  'g',
);
const TYPED_LENGTH = /\btypedLength\s*\(/g;
const TYPED_LENGTH_TEST = /\btypedLength\s*\(/;
const SLIDERS = new RegExp(`${QUALIFIED}(Slider|RangeSlider)\\s*\\(`, 'g');
const VALUE_FINISHED = /\bonValueChangeFinished\s*=(?!=)/;
const BOXES = new RegExp(`${QUALIFIED}(ExposedDropdownMenuBox|PullToRefreshBox)\\s*\\(`, 'g');
const LINKS = new RegExp(`${QUALIFIED}LinkAnnotation\\.(Url|Clickable)\\s*\\(`, 'g');
const POINTER_INPUT = /\.pointerInput\b/g;
const TAP_GESTURES = /\bdetectTapGestures\b/;
const WRAPPERS = new RegExp(`${QUALIFIED}(Primary|Plain|Options|Link|DialogButton)\\s*\\(`, 'g');
const CONTENT_ARG = /^\s*(\w+)\s*=\s*\{/;
const ACTION_ARG = /^(on[A-Z]\w*|linkInteractionListener)$/;
const NO_ACTION = /\b(onClick|onCheckedChange|onSelectedChange)\s*=\s*null\b/;
const HAS_ON_CLICK = /\bonClick\s*=/;
const MARKERS =
  /\b(tracked|trackedId|trackedClick|trackedToggle)\s*\(|\bAnalytics\.click\s*\(|\b\w*[cC]ommands\.run\s*\(/;
const ID_CALLS = /\b(tracked|trackedId|trackedClick|trackedToggle|Analytics\.click)\s*\(/g;
const EVENT_ARGS = /\bevent\s*=(?!=)/g;
const EVENT_ARGS_TEST = /\bevent\s*=(?!=)/;
const DIALOG_CALLS = /\brememberTrackedDialog\s*\(/g;
const UNTRACKED = /\/\/\s*untracked:([^\r\n]*)/;
const REASON_WORDS = 3;
const DIALOG_REACH = 40;

const TITLE_ARG = /\btitle\s*=\s*/g;
const DOLLAR_NAME = /\$[A-Za-z_][A-Za-z0-9_]*/g;
const WRITTEN_FONT = /\b(fontSize|lineHeight)\s*=\s*[\d.]+\s*\.(sp|em)\b|\b\d+(\.\d+)?\.sp\b/;
const RAW_TYPOGRAPHY =
  /\bMaterialTheme\s*\.\s*typography\b|\btypography\s*\.\s*(display|headline|title|body|label)(Large|Medium|Small)\b/;
const NO_YJS_PATTERNS = [
  /Base64\.getDecoder|android\.util\.Base64\.decode|\.decodeBase64\(/,
  /readVarUint|readVarInt|decodeStateVector|encodeStateVector|readUpdate|mergeUpdates/,
  /\by[-_]?crdt\b|\byrs\b|\bYDoc\b/i,
];
const SUSPEND_FUN = /\bsuspend\s+fun\b/g;
const COROUTINE_BLOCK =
  /\b(launch|launchReporting|async|withContext|withTimeout|withTimeoutOrNull|runBlocking|LaunchedEffect|produceState|coroutineScope|supervisorScope)\b/g;
const RUN_CATCHING = /\brunCatching\s*\{/g;
const COMPOSABLE_ANNOTATION = /@Composable\b/g;
// A notebook's engine called on any graph: `graph.api.x(`, `hub.graph(id).api.x(`, `root.graph.api.x(`.
const GRAPH_API_CALL = /[\w)]\??\.api\??\.\w+\s*[({]/g;
// The in-page server and its routes are gone (A1753, A1984): what a comment means is the engine.
const RETIRED_ROUTE = /\/api\/[a-z]/;
const CLICK_ID_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,4}$/;
const SETTING_LITERAL = /"([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9]+)*)"/g;
const SETTING_TEMPLATE =
  /(?:setting|recordValue|record)\(\s*(?:"setting",\s*)?"([a-z][a-zA-Z0-9.]*\.)\$/g;

/** Settings in the catalogue that Android intentionally does not have. */
const NOT_ON_ANDROID = new Set([
  'titleBar.compact',
  'menuBar.icon',
  'capture.hotkey',
  'updates.auto',
  'updates.channel',
  'meaning.enabled',
  'tooltip.delay',
  'metadata.statusBar',
]);

/**
 * @param {string} line
 * @returns {string | null}
 */
function reasonOf(line) {
  const m = UNTRACKED.exec(line);
  return m?.[1] !== undefined ? m[1].trim() : null;
}

/**
 * @param {string} reason
 * @returns {number}
 */
function wordsIn(reason) {
  return reason.split(/\s+/).filter((word) => /[A-Za-z0-9\p{L}\p{N}]/u.test(word)).length;
}

/**
 * @param {string} ch
 * @returns {boolean}
 */
function isIdentChar(ch) {
  return /[A-Za-z0-9_.]/.test(ch);
}

/**
 * @param {string} dir
 * @param {Set<string>} exts
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walkFiles(dir, exts, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'build' || entry.name === '.gradle' || entry.name === 'node_modules') {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (entry.isFile()) {
      const dot = entry.name.lastIndexOf('.');
      const ext = dot >= 0 ? entry.name.slice(dot + 1) : '';
      if (exts.has(ext)) out.push(full);
    }
  }
  out.sort();
  return out;
}

/** Kotlin source lexed into code, string, and comment bytes (1:1 port of `ControlScan.Source`). */
class KotlinSource {
  /** @param {string} text */
  constructor(text) {
    /** @type {string} */
    this.text = text;
    /** @type {Uint8Array} */
    this.kinds = new Uint8Array(text.length);
    /** @type {number} */
    this.templates = 0;
    /** @type {number[]} */
    this.lineStarts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') this.lineStarts.push(i + 1);
    }
    this.#lexCode(0, false);
  }

  /** @param {number} at */
  code(at) {
    return this.kinds[at] === CODE && !this.#lineText(this.line(at)).startsWith('import ');
  }

  /** @param {number} at */
  line(at) {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((this.lineStarts[mid] ?? 0) <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  }

  /** @param {number} line */
  #lineText(line) {
    if (line < 1 || line > this.lineStarts.length) return '';
    const start = this.lineStarts[line - 1];
    const end = line < this.lineStarts.length ? this.lineStarts[line] : this.text.length;
    return this.text.slice(start, end);
  }

  /** @param {number} at */
  exempt(at) {
    const ln = this.line(at);
    for (const n of [ln, ln - 1]) {
      const reason = reasonOf(this.#lineText(n));
      if (reason !== null && wordsIn(reason) >= REASON_WORDS) return true;
    }
    return false;
  }

  /** @returns {number[]} */
  shortReasons() {
    /** @type {number[]} */
    const out = [];
    for (let n = 1; n <= this.lineStarts.length; n++) {
      const lt = this.#lineText(n);
      const reason = reasonOf(lt);
      if (reason === null) continue;
      const at = (this.lineStarts[n - 1] ?? 0) + lt.indexOf('untracked:');
      if (this.kinds[at] === COMMENT && wordsIn(reason) < REASON_WORDS) out.push(n);
    }
    return out;
  }

  /**
   * @param {number} open
   * @param {number} close
   */
  ownArgs(open, close) {
    let own = '';
    let from = open + 1;
    while (from < close) {
      const arg = this.argument(from);
      const m = CONTENT_ARG.exec(arg);
      const name = m?.[1] ?? null;
      if (name === null || ACTION_ARG.test(name)) own += arg;
      own += ',';
      from += arg.length + 1;
    }
    return `(${own})`;
  }

  /** @param {number} at */
  declared(at) {
    let i = at - 1;
    if (i >= 0 && this.text[i] === '.') {
      while (i >= 0 && isIdentChar(this.text[i] ?? '')) i--;
    }
    while (i >= 0 && this.text[i] === ' ') i--;
    if (i >= 0 && this.text[i] === '>') {
      while (i >= 0 && this.text[i] !== '<') i--;
      i--;
      while (i >= 0 && this.text[i] === ' ') i--;
    }
    return i >= 2 && this.text.slice(Math.max(0, i - 2), i + 1) === 'fun';
  }

  /** @param {number} from */
  skipSpace(from) {
    let i = from;
    while (i < this.text.length && (/\s/.test(this.text[i] ?? '') || this.kinds[i] === COMMENT))
      i++;
    return i;
  }

  /**
   * @param {number} open
   * @returns {number | null}
   */
  close(open) {
    const opening = this.text[open];
    const closing = opening === '(' ? ')' : opening === '{' ? '}' : ']';
    let depth = 0;
    for (let i = open; i < this.text.length; i++) {
      if (this.kinds[i] !== CODE) continue;
      const c = this.text[i];
      if (c === '(' || c === '{' || c === '[') depth++;
      if (c === ')' || c === '}' || c === ']') {
        depth--;
        if (depth === 0) return c === closing ? i : null;
      }
    }
    return null;
  }

  /** @param {number} from */
  argument(from) {
    let depth = 0;
    for (let i = from; i < this.text.length; i++) {
      if (this.kinds[i] !== CODE) continue;
      const c = this.text[i];
      if (c === '(' || c === '{' || c === '[') depth++;
      else if (c === ')' || c === '}' || c === ']') {
        if (depth === 0) return this.text.slice(from, i);
        depth--;
      } else if (c === ',' && depth === 0) {
        return this.text.slice(from, i);
      }
    }
    return this.text.slice(from);
  }

  /** @param {string} args */
  firstArgument(args) {
    let depth = 0;
    for (let i = 0; i < args.length; i++) {
      const c = args[i];
      if (c === '(' || c === '{' || c === '[') depth++;
      else if (c === ')' || c === '}' || c === ']') {
        if (depth === 0) return args.slice(0, i);
        depth--;
      } else if (c === ',' && depth === 0) {
        return args.slice(0, i);
      }
    }
    return args;
  }

  /**
   * @param {number} from
   * @param {number} to
   * @returns {Array<[number, string]>}
   */
  literals(from, to) {
    /** @type {Array<[number, string]>} */
    const found = [];
    let i = from;
    while (i < to) {
      if (this.kinds[i] === CODE && this.text[i] === '"' && !this.text.startsWith('"""', i)) {
        let j = i + 1;
        while (j < this.text.length && this.kinds[j] === STRING) j++;
        found.push([i, this.text.slice(i + 1, j)]);
        i = j + 1;
      } else {
        i++;
      }
    }
    return found;
  }

  /**
   * @param {number} start
   * @param {boolean} inTemplate
   */
  #lexCode(start, inTemplate) {
    let i = start;
    let depth = 0;
    const text = this.text;
    while (i < text.length) {
      const c = text[i];
      if (text.startsWith('//', i)) {
        while (i < text.length && text[i] !== '\n') this.kinds[i++] = COMMENT;
      } else if (text.startsWith('/*', i)) {
        i = this.#lexComment(i);
      } else if (text.startsWith('"""', i)) {
        i = this.#lexString(i, true);
      } else if (c === '"') {
        i = this.#lexString(i, false);
      } else if (c === "'") {
        this.kinds[i] = CODE;
        let j = i + 1;
        while (j < text.length && text[j] !== "'" && text[j] !== '\n') {
          if (text[j] === '\\') j++;
          j++;
        }
        for (let k = i + 1; k < Math.min(j, text.length); k++) this.kinds[k] = STRING;
        if (j < text.length) this.kinds[j] = CODE;
        i = j + 1;
      } else {
        this.kinds[i] = inTemplate ? STRING : CODE;
        if (c === '{') depth++;
        if (c === '}') {
          if (inTemplate && depth === 0) return i + 1;
          depth--;
        }
        i++;
      }
    }
    return i;
  }

  /** @param {number} start */
  #lexComment(start) {
    let i = start;
    let depth = 0;
    const text = this.text;
    while (i < text.length) {
      if (text.startsWith('/*', i)) {
        depth++;
        this.kinds[i] = COMMENT;
        this.kinds[i + 1] = COMMENT;
        i += 2;
      } else if (text.startsWith('*/', i)) {
        depth--;
        this.kinds[i] = COMMENT;
        this.kinds[i + 1] = COMMENT;
        i += 2;
        if (depth === 0) return i;
      } else {
        this.kinds[i++] = COMMENT;
      }
    }
    return i;
  }

  /**
   * @param {number} start
   * @param {boolean} raw
   */
  #lexString(start, raw) {
    const text = this.text;
    const quote = raw ? 3 : 1;
    const edge = this.templates > 0 ? STRING : CODE;
    this.kinds[start] = edge;
    let i = start + quote;
    while (i < text.length) {
      if (raw && text.startsWith('"""', i)) {
        let end = i + 3;
        while (end < text.length && text[end] === '"') end++;
        for (let k = i; k < end - 3; k++) this.kinds[k] = STRING;
        for (let k = end - 3; k < end; k++) this.kinds[k] = edge;
        return end;
      }
      if (!raw && text[i] === '"') {
        this.kinds[i] = edge;
        return i + 1;
      }
      if (!raw && text[i] === '\\') {
        this.kinds[i] = STRING;
        if (i + 1 < text.length) this.kinds[i + 1] = STRING;
        i += 2;
        continue;
      }
      if (text.startsWith('${', i)) {
        this.kinds[i] = STRING;
        this.kinds[i + 1] = STRING;
        this.templates++;
        i = this.#lexCode(i + 2, true);
        this.templates--;
        continue;
      }
      this.kinds[i++] = STRING;
    }
    return i;
  }
}

/**
 * @param {string} rootDir
 * @returns {{
 *   problems: string[];
 *   uses: Array<{ kind: string; name: string; where: string }>;
 *   controls: number;
 *   dialogs: number;
 *   fields: number;
 * }}
 */
export function scanTrackedControls(rootDir) {
  /** @type {string[]} */
  const problems = [];
  /** @type {Array<{ kind: string; name: string; where: string }>} */
  const uses = [];
  let controls = 0;
  let dialogs = 0;
  let fields = 0;

  const files = walkFiles(rootDir, new Set(['kt']));
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const source = new KotlinSource(text);
    const name = relative(rootDir, file).replace(/\\/g, '/');
    /** @param {number} at */
    const where = (at) => `${name}:${source.line(at)}`;

    /**
     * @param {number} at
     * @param {string} span
     * @param {string} what
     */
    const check = (at, span, what) => {
      controls++;
      if (MARKERS.test(span)) return;
      if (source.exempt(at)) return;
      problems.push(`${where(at)}: ${what} has no tracked id or command`);
    };

    /**
     * @param {RegExp} pattern
     * @param {(at: number, args: string, what: string) => void} each
     */
    const calls = (pattern, each) => {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text)) !== null) {
        const at = match.index;
        if (!source.code(at) || source.declared(at)) continue;
        const open = at + match[0].length - 1;
        const close = source.close(open);
        if (close === null) continue;
        each(at, source.ownArgs(open, close), match[1] ?? '');
      }
    };

    calls(CONTROLS, (at, args, what) => {
      if (!NO_ACTION.test(args)) check(at, args, what);
    });
    calls(CLICKABLE_CONTAINERS, (at, args, what) => {
      if (HAS_ON_CLICK.test(args) && !NO_ACTION.test(args)) check(at, args, what);
    });
    calls(BOXES, (at, args, what) => check(at, args, what));
    calls(LINKS, (at, args, what) => check(at, args, `LinkAnnotation.${what}`));
    calls(SLIDERS, (at, args, what) => {
      controls++;
      const finished = VALUE_FINISHED.exec(args);
      const marked =
        finished !== null &&
        MARKERS.test(source.firstArgument(args.slice(finished.index + finished[0].length)));
      if (!marked && !source.exempt(at)) {
        problems.push(`${where(at)}: ${what} has no tracked onValueChangeFinished`);
      }
    });
    calls(WRAPPERS, (at, args, what) => {
      controls++;
      if (!EVENT_ARGS_TEST.test(args) && !source.exempt(at)) {
        problems.push(`${where(at)}: ${what} has no event =`);
      }
    });

    POINTER_INPUT.lastIndex = 0;
    for (let match; (match = POINTER_INPUT.exec(text)) !== null;) {
      const at = match.index;
      if (!source.code(at)) continue;
      const open = source.skipSpace(at + match[0].length);
      if (open >= text.length || text[open] !== '(') continue;
      const close = source.close(open);
      if (close === null) continue;
      const body = source.skipSpace(close + 1);
      if (body >= text.length || text[body] !== '{') continue;
      const end = source.close(body);
      if (end === null) continue;
      const span = text.slice(at, end + 1);
      if (TAP_GESTURES.test(span)) check(at, span, 'pointerInput tap gesture');
    }

    for (const line of source.shortReasons()) {
      problems.push(`${name}:${line}: \`// untracked:\` needs a reason of three words or more`);
    }

    MODIFIERS.lastIndex = 0;
    for (let match; (match = MODIFIERS.exec(text)) !== null;) {
      const at = match.index;
      if (!source.code(at)) continue;
      let end = at + match[0].length - 1;
      let next = source.skipSpace(end + 1);
      let named = false;
      if (next < text.length && text[next] === '(') {
        const close = source.close(next);
        if (close === null) continue;
        named = HAS_ON_CLICK.test(text.slice(next, close));
        end = close;
        next = source.skipSpace(end + 1);
      }
      if (!named && next < text.length && text[next] === '{') {
        const closed = source.close(next);
        if (closed === null) continue;
        end = closed;
      }
      check(at, text.slice(at, end + 1), match[1] ?? '');
    }

    /** @type {number[]} */
    const tracked = [];
    DIALOG_CALLS.lastIndex = 0;
    for (let match; (match = DIALOG_CALLS.exec(text)) !== null;) {
      if (source.code(match.index)) tracked.push(match.index);
    }

    /** @type {Array<[number, number]>} */
    const dialogSpans = [];
    DIALOGS.lastIndex = 0;
    for (let match; (match = DIALOGS.exec(text)) !== null;) {
      const at = match.index;
      if (!source.code(at) || source.declared(at)) continue;
      dialogs++;
      const open = at + match[0].length - 1;
      const close = source.close(open);
      if (close === null) continue;
      let end = close;
      const next = source.skipSpace(close + 1);
      if (next < text.length && text[next] === '{') {
        end = source.close(next) ?? close;
      }
      dialogSpans.push([at, end]);
      const ln = source.line(at);
      const near = tracked.some(
        (pos) => (pos >= at && pos <= end) || (pos < at && ln - source.line(pos) <= DIALOG_REACH),
      );
      if (!near && !source.exempt(at)) {
        problems.push(`${where(at)}: ${match[1]} is not tracked by name (rememberTrackedDialog)`);
      }
    }

    calls(TEXT_FIELDS, (at, args, what) => {
      if (!dialogSpans.some(([s, e]) => at >= s && at <= e)) return;
      fields++;
      if (!TYPED_LENGTH_TEST.test(args) && !source.exempt(at)) {
        problems.push(`${where(at)}: ${what} in a dialog records no typed length (typedLength)`);
      }
    });

    /**
     * @param {string} kind
     * @param {number} from
     */
    const collectLiterals = (kind, from) => {
      const expr = source.argument(from);
      for (const [pos, literal] of source.literals(from, from + expr.length)) {
        if (literal.includes('$')) {
          problems.push(`${where(pos)}: "${literal}" is built from data`);
        } else {
          uses.push({ kind, name: literal, where: where(pos) });
        }
      }
    };

    ID_CALLS.lastIndex = 0;
    for (let match; (match = ID_CALLS.exec(text)) !== null;) {
      if (source.code(match.index) && !source.declared(match.index)) {
        collectLiterals('click', match.index + match[0].length);
      }
    }
    EVENT_ARGS.lastIndex = 0;
    for (let match; (match = EVENT_ARGS.exec(text)) !== null;) {
      if (source.code(match.index)) {
        collectLiterals('click', match.index + match[0].length);
      }
    }
    DIALOG_CALLS.lastIndex = 0;
    for (let match; (match = DIALOG_CALLS.exec(text)) !== null;) {
      if (source.code(match.index) && !source.declared(match.index)) {
        collectLiterals('dialog', match.index + match[0].length);
      }
    }
    TYPED_LENGTH.lastIndex = 0;
    for (let match; (match = TYPED_LENGTH.exec(text)) !== null;) {
      if (source.code(match.index) && !source.declared(match.index)) {
        collectLiterals('input', match.index + match[0].length);
      }
    }
  }

  return { problems, uses, controls, dialogs, fields };
}

/** @param {string} text */
function placeheld(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('${', i)) {
      let depth = 0;
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '{') depth++;
        if (text[j] === '}' && --depth === 0) break;
        j++;
      }
      out += 'X';
      i = j + 1;
    } else {
      out += text[i++];
    }
  }
  return out.replace(DOLLAR_NAME, 'X');
}

/**
 * Checks all six Android Kotlin source conventions against `repoRoot`.
 * @param {string} repoRoot
 * @returns {string[]}
 */
export function runConventions(repoRoot) {
  /** @type {string[]} */
  const errors = [];
  const androidRoot = join(repoRoot, 'apps/android');
  const appSources = join(androidRoot, 'app/src/main/java');
  const engineModuleSources = ['notebook-api', 'bridge', 'shared-rules'].map((m) =>
    join(androidRoot, `${m}/src/main/kotlin`),
  );
  const analyticsCataloguePath = join(androidRoot, 'contract/analytics-catalogue-v1.json');
  const analyticsContractPath = join(androidRoot, 'contract/analytics-v1.json');

  // 1. Tracked controls + catalogue + retired IDs + Android setting coverage.
  const scan = scanTrackedControls(appSources);
  if (scan.controls <= 300) errors.push(`ControlScan sanity: only ${scan.controls} controls found`);
  if (scan.dialogs <= 20) errors.push(`ControlScan sanity: only ${scan.dialogs} dialogs found`);
  for (const problem of scan.problems) errors.push(`[tracked-controls] ${problem}`);

  /** @type {{ catalogue: Record<string, string[]> }} */
  const analyticsCatalogue = JSON.parse(readFileSync(analyticsCataloguePath, 'utf8'));
  /** @type {{ retiredClickNames: string[] }} */
  const analyticsContract = JSON.parse(readFileSync(analyticsContractPath, 'utf8'));
  const catalogueSets = new Map(
    Object.entries(analyticsCatalogue.catalogue).map(([k, v]) => [k, new Set(v)]),
  );
  let clickCount = 0;
  for (const use of scan.uses) {
    if (use.kind === 'click') clickCount++;
    const known = catalogueSets.get(use.kind)?.has(use.name) ?? false;
    if (!known || (use.kind === 'click' && !CLICK_ID_PATTERN.test(use.name))) {
      errors.push(
        `[analytics-catalogue] ${use.where}: ${use.kind} ${use.name} is not in catalogue`,
      );
    }
  }
  if (clickCount <= 100) errors.push(`ControlScan sanity: only ${clickCount} click ids found`);

  const appFiles = walkFiles(appSources, new Set(['kt']));
  const appTexts = appFiles.map((file) => ({
    file,
    rel: relative(appSources, file).replace(/\\/g, '/'),
    text: readFileSync(file, 'utf8'),
  }));

  const retired = analyticsContract.retiredClickNames;
  if (!retired.includes('toast.dismiss')) {
    errors.push('[retired-ids] contract lists no retired ids');
  }
  for (const { rel, text } of appTexts) {
    for (const id of retired) {
      if (text.includes(`"${id}"`)) {
        errors.push(`[retired-ids] ${rel}: writes retired id "${id}"`);
      }
    }
  }

  const engineFiles = engineModuleSources
    .flatMap((dir) => walkFiles(dir, new Set(['kt'])))
    .filter((f) => !['LocalSettings.kt', 'LocalSettingsCore.kt'].includes(basename(f)));
  const settingTexts = [
    ...appTexts.map((x) => x.text),
    ...engineFiles.map((f) => readFileSync(f, 'utf8')),
  ];
  const settingLiterals = new Set();
  const settingTemplates = new Set();
  for (const text of settingTexts) {
    SETTING_LITERAL.lastIndex = 0;
    for (let m; (m = SETTING_LITERAL.exec(text)) !== null;) settingLiterals.add(m[1]);
    SETTING_TEMPLATE.lastIndex = 0;
    for (let m; (m = SETTING_TEMPLATE.exec(text)) !== null;) settingTemplates.add(m[1]);
  }
  const templateList = [...settingTemplates];
  /** @param {string} name */
  const isRecordedSetting = (name) =>
    settingLiterals.has(name) || templateList.some((prefix) => name.startsWith(prefix));

  const catalogueSettings = analyticsCatalogue.catalogue.setting ?? [];
  for (const name of catalogueSettings) {
    if (!isRecordedSetting(name) && !NOT_ON_ANDROID.has(name)) {
      errors.push(`[settings-recorded] ${name} is neither recorded nor in NOT_ON_ANDROID`);
    }
  }
  for (const name of NOT_ON_ANDROID) {
    if (isRecordedSetting(name) || !catalogueSettings.includes(name)) {
      errors.push(`[settings-recorded] stale NOT_ON_ANDROID entry: ${name}`);
    }
  }

  // 2. Dialog Title Case.
  let dialogTitles = 0;
  for (const { rel, text } of appTexts) {
    const source = new KotlinSource(text);
    TITLE_DIALOGS.lastIndex = 0;
    for (let match; (match = TITLE_DIALOGS.exec(text)) !== null;) {
      if (!source.code(match.index)) continue;
      const open = match.index + match[0].length - 1;
      const close = source.close(open);
      if (close === null) continue;
      const argsStart = open + 1;
      const slice = text.slice(argsStart, close);
      TITLE_ARG.lastIndex = 0;
      let titleMatch = null;
      for (let m; (m = TITLE_ARG.exec(slice)) !== null;) {
        if (source.code(argsStart + m.index)) {
          titleMatch = m;
          break;
        }
      }
      if (!titleMatch) continue;
      const from = argsStart + titleMatch.index + titleMatch[0].length;
      const expr = source.argument(from);
      for (const [pos, literal] of source.literals(from, from + expr.length)) {
        dialogTitles++;
        const prob = titleCaseProblem(placeheld(literal));
        if (prob !== null) {
          errors.push(`[dialog-title-case] ${rel}:${source.line(pos)}: ${prob}`);
        }
      }
    }
  }
  if (dialogTitles < 15) {
    errors.push(`[dialog-title-case] sanity: only ${dialogTitles} dialog titles found`);
  }

  // 3. Text roles only (no literal .sp/.em or raw MaterialTheme.typography outside TextRoles.kt).
  if (appFiles.length <= 50) {
    errors.push(`[text-roles] sanity: expected >50 Kotlin files, got ${appFiles.length}`);
  }
  for (const { file, rel, text } of appTexts) {
    const isTextRoles = basename(file) === 'TextRoles.kt';
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (WRITTEN_FONT.test(line)) {
        errors.push(`[text-roles] ${rel}:${i + 1}: ${line.trim()} (name a TextRoles role, A1561)`);
      }
      if (!isTextRoles && RAW_TYPOGRAPHY.test(line)) {
        errors.push(
          `[text-roles] ${rel}:${i + 1}: ${line.trim()} (name a MaterialTheme.roles role, A1561)`,
        );
      }
    }
  }

  // 4. OutlinedTextField wrapper (`Fields.kt` only).
  for (const { file, rel, text } of appTexts) {
    if (
      basename(file) !== 'Fields.kt' &&
      text.includes('import androidx.compose.material3.OutlinedTextField\n')
    ) {
      errors.push(
        `[outlined-field] ${rel}: import app.penmoss.ui.common.OutlinedTextField instead`,
      );
    }
  }

  // 5. No raw AlertDialog / BasicAlertDialog outside PenmossDialog.kt.
  const penmossDialogPath = join(appSources, 'app/penmoss/ui/common/PenmossDialog.kt');
  if (!statSync(penmossDialogPath, { throwIfNoEntry: false })?.isFile()) {
    errors.push('[penmoss-dialog] PenmossDialog.kt has moved');
  }
  for (const { file, rel, text } of appTexts) {
    if (file === penmossDialogPath) continue;
    const source = new KotlinSource(text);
    RAW_ALERT_DIALOGS.lastIndex = 0;
    for (let match; (match = RAW_ALERT_DIALOGS.exec(text)) !== null;) {
      if (source.code(match.index) && !source.declared(match.index)) {
        errors.push(
          `[penmoss-dialog] ${rel}:${source.line(match.index)}: use PenmossDialog instead of ${match[1]}`,
        );
      }
    }
  }

  // 5b. What opens fits a short window (A2058).
  for (const { rel, text } of appTexts) {
    for (const line of findUnscrolled(text)) {
      errors.push(
        `[opens-in-window] ${rel}:${line}: give its content a scroll, so its last item can be reached on a phone on its side`,
      );
    }
  }

  // 6. Never parse Yjs or decode Base64 updates in Kotlin (A11).
  const allKotlin = walkFiles(androidRoot, new Set(['kt', 'kts']));
  if (allKotlin.length <= 10) {
    errors.push(`[no-yjs-in-kotlin] sanity: found only ${allKotlin.length} Kotlin files`);
  }
  for (const file of allKotlin) {
    const rel = relative(androidRoot, file).replace(/\\/g, '/');
    const lines = readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      for (const pattern of NO_YJS_PATTERNS) {
        if (pattern.test(line)) {
          errors.push(`[no-yjs-in-kotlin] ${rel}:${i + 1}: ${line.trim()}`);
        }
      }
    }
  }

  // 7. No `runCatching` inside suspending functions or coroutine builders (use `attempt {}`, A11, PEN-412).
  const mainKotlinFiles = [
    ...appFiles,
    ...engineModuleSources.flatMap((dir) => walkFiles(dir, new Set(['kt']))),
    ...walkFiles(join(androidRoot, 'engine-git/src/main/kotlin'), new Set(['kt'])),
  ];
  for (const file of mainKotlinFiles) {
    const rel = relative(androidRoot, file).replace(/\\/g, '/');
    const text = readFileSync(file, 'utf8');
    for (const line of findSuspendingRunCatching(text)) {
      errors.push(
        `[suspending-run-catching] ${rel}:${line}: use app.penmoss.engine.attempt {} instead of runCatching {} in suspending/coroutine code`,
      );
    }
  }

  // 8. No notebook engine calls inside `@Composable` functions, in `ui/` or beside it (PEN-412).
  for (const { rel, text } of appTexts) {
    for (const line of findComposableApiCalls(text)) {
      errors.push(
        `[no-composable-api] ${rel}:${line}: move the notebook engine call into a screen state holder / model (docs/android.md, One model per screen)`,
      );
    }
  }

  // 9. No routes of the retired in-page server (PEN-413).
  for (const file of mainKotlinFiles) {
    const rel = relative(androidRoot, file).replace(/\\/g, '/');
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (RETIRED_ROUTE.test(line)) {
        errors.push(`[retired-route] ${rel}:${i + 1}: name the engine's operation (NotebookOps)`);
      }
      // 10. Android's ICU regex refuses the (?U) flag, which the JVM's tests accept (b17).
      if (line.replace(/\/\/.*/, '').includes('(?U)')) {
        errors.push(`[regex-flag] ${rel}:${i + 1}: Android refuses (?U); write the class out`);
      }
    });
  }

  return errors;
}

/**
 * Finds the body range `[start, end]` of a `fun` declaration starting at `funPos`.
 * Handles both block bodies `{ ... }` and expression bodies `= ...`.
 * @param {KotlinSource} source
 * @param {number} funPos
 * @returns {[number, number] | null}
 */
function functionBodyRange(source, funPos) {
  const text = source.text;
  let i = funPos;
  let parenDepth = 0;
  let angleDepth = 0;
  while (i < text.length) {
    if (source.kinds[i] !== CODE) {
      i++;
      continue;
    }
    const c = text[i];
    if (c === '(') parenDepth++;
    else if (c === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (c === '<' && parenDepth === 0) angleDepth++;
    else if (c === '>' && parenDepth === 0) angleDepth = Math.max(0, angleDepth - 1);
    else if (parenDepth === 0 && angleDepth === 0) {
      if (c === '{') {
        const close = source.close(i);
        return close !== null ? [i, close] : null;
      }
      if (c === '=') {
        // Expression body: scan until a balanced newline followed by another declaration or `}`.
        let depth = 0;
        let j = i + 1;
        while (j < text.length) {
          if (source.kinds[j] === CODE) {
            const ch = text[j];
            if (ch === '(' || ch === '{' || ch === '[') depth++;
            else if (ch === ')' || ch === '}' || ch === ']') {
              if (depth === 0) return [i, j];
              depth--;
            } else if (depth === 0 && ch === '\n') {
              const next = source.skipSpace(j + 1);
              if (
                next >= text.length ||
                text[next] === '}' ||
                /^(?:@\w+|(?:private|internal|public|protected|override|suspend|inline|fun|val|var|class|object|interface|data|sealed|enum)\b)/.test(
                  text.slice(next),
                )
              ) {
                return [i, j];
              }
            }
          }
          j++;
        }
        return [i, text.length];
      }
    }
    i++;
  }
  return null;
}

/**
 * The lines of bottom sheets whose own content never scrolls, and of calendars given no scroll. A
 * sheet handed its content by its caller is the caller's to check; one whose scroll is out of
 * sight here says so in a comment.
 *
 * @param {string} text
 * @returns {number[]}
 */
export function findUnscrolled(text) {
  const source = new KotlinSource(text);
  /** @type {number[]} */
  const lines = [];
  OPENED.lastIndex = 0;
  for (let match; (match = OPENED.exec(text)) !== null;) {
    if (!source.code(match.index) || source.declared(match.index)) continue;
    const open = match.index + match[0].length - 1;
    const close = source.close(open);
    if (close === null) continue;
    let shown = text.slice(open, close);
    if (match[1] === 'ModalBottomSheet') {
      const body = source.skipSpace(close + 1);
      if (text[body] !== '{') continue;
      shown = text.slice(body, source.close(body) ?? body);
    }
    if (!SCROLLS.test(shown)) lines.push(source.line(match.index));
  }
  return lines;
}

/**
 * Returns 1-based line numbers of `runCatching {` calls inside `suspend fun` bodies or
 * coroutine builder blocks (`launch`, `async`, `withContext`, `LaunchedEffect`, `produceState`, etc.).
 * @param {string} text
 * @returns {number[]}
 */
export function findSuspendingRunCatching(text) {
  const source = new KotlinSource(text);
  /** @type {Array<[number, number]>} */
  const ranges = [];

  SUSPEND_FUN.lastIndex = 0;
  for (let m; (m = SUSPEND_FUN.exec(text)) !== null;) {
    if (!source.code(m.index)) continue;
    const range = functionBodyRange(source, m.index);
    if (range) ranges.push(range);
  }

  COROUTINE_BLOCK.lastIndex = 0;
  for (let m; (m = COROUTINE_BLOCK.exec(text)) !== null;) {
    if (!source.code(m.index)) continue;
    let pos = source.skipSpace(m.index + m[0].length);
    if (text[pos] === '<') {
      while (pos < text.length && !(source.kinds[pos] === CODE && text[pos] === '>')) pos++;
      pos = source.skipSpace(pos + 1);
    }
    if (text[pos] === '(') {
      const close = source.close(pos);
      if (close === null) continue;
      pos = source.skipSpace(close + 1);
    }
    if (text[pos] === '{') {
      const close = source.close(pos);
      if (close !== null) ranges.push([pos, close]);
    }
  }

  if (ranges.length === 0) return [];
  /** @type {number[]} */
  const lines = [];
  RUN_CATCHING.lastIndex = 0;
  for (let m; (m = RUN_CATCHING.exec(text)) !== null;) {
    if (!source.code(m.index)) continue;
    if (ranges.some(([start, end]) => m.index >= start && m.index <= end)) {
      lines.push(source.line(m.index));
    }
  }
  return lines;
}

/**
 * Returns 1-based line numbers of notebook engine calls (`….api.x(…)`) inside `@Composable` function bodies.
 * @param {string} text
 * @returns {number[]}
 */
export function findComposableApiCalls(text) {
  const source = new KotlinSource(text);
  /** @type {Array<[number, number]>} */
  const ranges = [];

  COMPOSABLE_ANNOTATION.lastIndex = 0;
  for (let m; (m = COMPOSABLE_ANNOTATION.exec(text)) !== null;) {
    if (!source.code(m.index)) continue;
    // Only top-level/member @Composable function declarations (skip lambda/type annotations like `(@Composable () -> Unit)`).
    let pos = source.skipSpace(m.index + m[0].length);
    // Skip any other annotations or modifiers before `fun`.
    while (pos < text.length) {
      if (text[pos] === '@') {
        while (pos < text.length && /[@A-Za-z0-9_.]/.test(text[pos] ?? '')) pos++;
        if (text[pos] === '(') {
          const close = source.close(pos);
          if (close === null) break;
          pos = close + 1;
        }
        pos = source.skipSpace(pos);
        continue;
      }
      const mod =
        /^(?:private|internal|public|protected|override|inline|noinline|crossinline)\b/.exec(
          text.slice(pos),
        );
      if (mod) {
        pos = source.skipSpace(pos + mod[0].length);
        continue;
      }
      break;
    }
    if (!/^fun\b/.test(text.slice(pos))) continue;
    const range = functionBodyRange(source, pos);
    if (range) ranges.push(range);
  }

  if (ranges.length === 0) return [];
  /** @type {number[]} */
  const lines = [];
  GRAPH_API_CALL.lastIndex = 0;
  for (let m; (m = GRAPH_API_CALL.exec(text)) !== null;) {
    if (!source.code(m.index)) continue;
    if (ranges.some(([start, end]) => m.index >= start && m.index <= end)) {
      lines.push(source.line(m.index));
    }
  }
  return lines;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const repoRoot = resolve(fileURLToPath(import.meta.url), '../..');
  const errors = runConventions(repoRoot);
  if (errors.length > 0) {
    console.error(
      `Android convention check failed (${errors.length} problem(s)):\n` + errors.join('\n'),
    );
    process.exit(1);
  }
  console.log('Android conventions OK.');
}
