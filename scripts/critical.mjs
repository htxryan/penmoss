#!/usr/bin/env node
// The critical-scenario register (PEN-402): what Penmoss must never break, each scenario with the
// tests that guard it, by file and title. `task critical:check` fails when a listed test is gone,
// renamed or skipped, so a refactor cannot drop a guard without saying which test replaces it:
// change the entry here in the same pull request. A scenario with no test yet names the work
// that adds one (`pending`) and is listed as unguarded.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @typedef {{ file: string, title: string }} Guard */
/** @typedef {{ id: string, name: string, tests: Guard[], pending?: string }} Scenario */

/** @type {Scenario[]} */
export const SCENARIOS = [
  {
    id: 'S1',
    name: 'Two writers edit the same notebook and converge',
    tests: [
      {
        file: 'packages/git-notebook/test/converge.test.ts',
        title: 'per-writer logs converge (seeds that found bugs)',
      },
      {
        file: 'packages/git-notebook/test/node-sync.test.ts',
        title:
          'two devices over HTTP converge, with a partial clone that fetches blobs in one batch',
      },
      {
        file: 'apps/web/test/e2e/notes.spec.ts',
        title: 'a second Mac lists a note from the remote, and opens it',
      },
      {
        file: 'packages/model/test/properties.test.ts',
        title: 'merges two writers per property; on one property the last writer wins',
      },
    ],
  },
  {
    id: 'S2',
    name: 'An edit made just before a reload is kept',
    tests: [
      {
        file: 'apps/web/test/e2e/unload-save.spec.ts',
        title:
          'a note edit made just before a reload is kept on this device, with the remote out of reach',
      },
      {
        file: 'apps/web/test/e2e/notes.spec.ts',
        title: 'creates a note, edits it, and reloads it from IndexedDB before the network answers',
      },
    ],
  },
  {
    id: 'S3',
    name: 'An agent edits the note a person is typing in',
    tests: [
      {
        file: 'apps/web/test/e2e/agent-while-typing.spec.ts',
        title:
          'an agent edits the note being typed in: every keystroke and every change survives (S3)',
      },
      {
        file: 'packages/editor/test/focus-selection.test.ts',
        title: 'puts the editor’s selection on the page at once, before any key',
      },
    ],
  },
  {
    id: 'S4',
    name: 'An edit from a stale base is refused, never applied over newer text',
    tests: [
      {
        file: 'packages/git-notebook/test/local.test.ts',
        title: 'creates, finds, reads and edits notes as the server does',
      },
      {
        file: 'packages/git-notebook/test/kind-tools.test.ts',
        title:
          'refuses a write to a file changed since its baseVersion, and lets other files through (PEN-335)',
      },
    ],
  },
  {
    id: 'S5',
    name: "Reverting the agent's edit keeps the person's",
    tests: [
      {
        file: 'apps/web/test/e2e/history.spec.ts',
        title: "reverts an agent's edit, keeping a later edit by the user",
      },
      {
        file: 'apps/android/app/src/test/java/app/penmoss/ui/history/HistoryModelTest.kt',
        title: 'revertUndoesTheAgentsChangeAndListsWhatOverlapped',
      },
      {
        file: 'apps/android/app/src/test/java/app/penmoss/ui/history/HistoryModelTest.kt',
        title: 'revertKeepsUnsentEdits',
      },
    ],
  },
  {
    id: 'S6',
    name: 'A note deleted for good never comes back',
    tests: [
      {
        file: 'apps/web/test/unit/engine-host.test.ts',
        title: 'never brings back a note deleted for good from a window’s copy (the PR #167 probe)',
      },
      {
        file: 'apps/android/engine-git/src/test/kotlin/app/penmoss/engine/git/GitCrossEngineTest.kt',
        title: 'aNoteDeletedForGoodNeverComesBackFromRoomsOldCopy',
      },
      {
        file: 'apps/web/test/e2e/history.spec.ts',
        title: 'Trash restores a note into its folder, and deletes it for good',
      },
    ],
  },
  {
    id: 'S7',
    name: 'Markdown round-trips byte for byte',
    tests: [
      {
        file: 'packages/core/test/markdown-fixtures.test.ts',
        title: 'round-trips the normalised form byte for byte',
      },
      {
        file: 'packages/core/test/line-symbols.test.ts',
        title: 'round-trips symbol lines byte for byte: the codec is unchanged (D2, A157)',
      },
    ],
  },
  {
    id: 'S8',
    name: 'The note is rendered to the repository exactly',
    tests: [
      {
        file: 'packages/git-notebook/test/mirror-golden.test.ts',
        title: 'renders through mirrorMarkdown exactly as the NoteDoc composed it',
      },
      {
        file: 'packages/git-notebook/test/mirror-golden.test.ts',
        title: 'gives every path, name and byte the server modules gave before the move',
      },
    ],
  },
  {
    id: 'S9',
    name: 'Android and the Mac sync one notebook',
    tests: [
      {
        file: 'apps/android/engine-git/src/test/kotlin/app/penmoss/engine/git/GitCrossEngineTest.kt',
        title: 'theMacsTagDescriptionsSurviveThePhonesSyncsAndItsOwnChanges',
      },
      {
        file: 'apps/android/engine-git/src/test/kotlin/app/penmoss/engine/git/GitCrossEngineTest.kt',
        title:
          'clearedOfflineNothingComesBackUntilASyncFetchedTheHeadThenOnlyWhatGitLacksAndTrashStaysTrash',
      },
    ],
  },
  {
    id: 'S10',
    name: "Typing through Android's keyboard writes exactly what was typed",
    tests: [
      {
        file: 'apps/android/app/src/androidTest/java/app/penmoss/editor/TypingInstrumentedTest.kt',
        title: 'composingThenCommittingEachWordWritesTheParagraphExactly',
      },
      {
        file: 'apps/android/app/src/androidTest/java/app/penmoss/editor/TypingInstrumentedTest.kt',
        title: 'enterAndBackspaceInAListMadeFromTheBar',
      },
    ],
  },
  {
    id: 'S11',
    name: 'Typing stays fast in a long note',
    tests: [
      {
        file: 'apps/web/test/e2e/budgets.spec.ts',
        title: 'T31: typing latency p95 < 16 ms in a 10,000-word note @budget',
      },
      {
        file: 'apps/android/app/src/androidTest/java/app/penmoss/editor/LongNoteTypingInstrumentedTest.kt',
        title: 'typingAtTheEndOfA10000WordNoteStaysQuick',
      },
    ],
  },
  {
    id: 'S12',
    name: 'Bases show, sort and filter their notes, and are kept as files',
    tests: [
      {
        file: 'apps/web/test/e2e/bases.spec.ts',
        title: 'a base shows its Table: sorted, filtered, summarised, each column named',
      },
      {
        file: 'packages/git-notebook/test/bases.test.ts',
        title: 'renders as Name.base beside the notes, owned by where it was put, not frontmatter',
      },
    ],
  },
  {
    id: 'S13',
    name: "A plug-in's frame stays sealed",
    tests: [
      { file: 'packages/plugin-runner/test/seal.test.ts', title: 'has no WebRTC' },
      {
        file: 'apps/web/test/e2e/plugin-frames.spec.ts',
        title: 'a page frame runs the item’s own files, started by the app, sealed from the viewer',
      },
    ],
  },
  {
    id: 'S14',
    name: 'A write over the relay’s MCP reaches the Mac',
    tests: [
      {
        file: 'apps/relay/test/relay.test.ts',
        title: "reads the Mac's notes, and a write reaches the Mac after the alarm",
      },
    ],
  },
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} text */
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Why a guard no longer guards, or null while it does: its file is gone, its title is not in it
 * (a test title as a string literal, or a Kotlin test's function name), or it is skipped.
 *
 * @param {Guard} guard
 * @param {(path: string) => string | null} read
 * @returns {string | null}
 */
export function problem(guard, read) {
  const source = read(guard.file);
  if (source === null) return 'its file is gone';
  if (guard.file.endsWith('.kt')) {
    const fun = new RegExp(`((?:@\\w+(?:\\([^)]*\\))?\\s+)*)fun\\s+${escape(guard.title)}\\s*\\(`);
    const found = fun.exec(source);
    if (!found) return 'no test has this name';
    if (/@Ignore\b/.test(found[1] ?? '')) return 'it is ignored';
    return null;
  }
  const literal = new RegExp(
    `(\\.(?:skip|fixme|todo)\\s*\\(\\s*)?(['"\`])${escape(guard.title)}\\2`,
  );
  const found = literal.exec(source);
  if (!found) return 'no test has this title';
  if (found[1]) return 'it is skipped';
  return null;
}

/**
 * Every guard that no longer guards, and the scenarios with no test yet.
 *
 * @param {Scenario[]} [scenarios]
 * @param {(path: string) => string | null} [read]
 */
export function check(scenarios = SCENARIOS, read = readRepo) {
  /** @type {{ id: string, guard: Guard, why: string }[]} */
  const broken = [];
  for (const scenario of scenarios) {
    for (const guard of scenario.tests) {
      const why = problem(guard, read);
      if (why) broken.push({ id: scenario.id, guard, why });
    }
  }
  const unguarded = scenarios.filter((scenario) => scenario.tests.length === 0);
  return { broken, unguarded };
}

/** @param {string} path */
function readRepo(path) {
  const full = join(root, path);
  return existsSync(full) ? readFileSync(full, 'utf8') : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { broken, unguarded } = check();
  for (const scenario of SCENARIOS) {
    const n = scenario.tests.length;
    const state = n ? `${n} ${n === 1 ? 'test' : 'tests'}` : `unguarded: ${scenario.pending}`;
    process.stdout.write(`${scenario.id.padEnd(4)}${scenario.name}: ${state}\n`);
  }
  for (const { id, guard, why } of broken) {
    process.stderr.write(`${id}: ${guard.file} › ${guard.title}: ${why}\n`);
  }
  if (broken.length) {
    process.stderr.write(
      'A critical scenario lost a guard: restore the test, or name the test that now guards it in scripts/critical.mjs.\n',
    );
  }
  process.exitCode = broken.length || unguarded.some((s) => !s.pending) ? 1 : 0;
}
