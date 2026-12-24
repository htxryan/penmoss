import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { EMBEDDING_GEMMA, fetchModel, modelId, modelPaths, vectorsDir } from '@penmoss/embed';
import { readdirSync } from 'node:fs';
import { expect, test, type ElectronApplication } from '@playwright/test';
import type { DesktopMeaningNote, DesktopMeaningStatus } from '@penmoss/host-api';
import {
  answerChecks,
  bareRepository,
  dataDir,
  DESKTOP,
  gitNotebook,
  go,
  launch,
  removeDataDirs,
  runInMainPage,
  type Launched,
} from './support';

// T76 (A1152, A1157, A1158): the embedding service, a utilityProcess main forks, with the real
// EmbeddingGemma from a pinned folder (PENMOSS_TEST_MODELS, by default the folder
// .github/scripts/meaning-check.sh keeps, downloaded once). The service never downloads here
// (PENMOSS_TEST_MEANING=no-download) and the app runs offline. The page reaches the service
// only through main's named calls (window.penmossDesktop.meaning).

const MODELS =
  process.env['PENMOSS_TEST_MODELS'] ||
  join(homedir(), 'Library', 'Caches', 'penmoss-ci', 'models');
const opened: Launched[] = [];

test.beforeAll(async () => {
  // The first run on a machine downloads the model (about 219 MB) into the pinned folder.
  test.setTimeout(15 * 60_000);
  mkdirSync(MODELS, { recursive: true });
  const home = dataDir();
  symlinkSync(MODELS, join(home, 'models'));
  await fetchModel(EMBEDDING_GEMMA, { home });
});
test.afterEach(async () => {
  for (const { app } of opened.splice(0)) await app.close().catch(() => undefined);
});
test.afterAll(() => removeDataDirs());

/** A ~/.penmoss with the pinned model: linked, or cloned (APFS) for a test that removes it. */
function meaningHome(copy = false): string {
  const home = dataDir();
  if (copy)
    execFileSync('cp', [
      process.platform === 'darwin' ? '-cR' : '-R',
      MODELS,
      join(home, 'models'),
    ]);
  else symlinkSync(MODELS, join(home, 'models'));
  return home;
}

async function start(home: string, env: Record<string, string> = {}): Promise<Launched> {
  const launched = await launch({
    offline: true,
    env: { PENMOSS_HOME: home, PENMOSS_TEST_MEANING: 'no-download', ...env },
  });
  opened.push(launched);
  return launched;
}

const note = (id: string, title: string, text: string): DesktopMeaningNote => ({
  id,
  version: 1,
  title,
  sections: [{ heading: null, path: [], text }],
});

const NOTES = [
  note(
    'ups',
    'UPS shutdown',
    'When the power fails the battery keeps the rack up and the guests shut down in order.',
  ),
  note('bread', 'Sourdough', 'Feed the starter flour and water every morning.'),
  note('trip', 'Japan trip', 'Shrines in Kyoto and the rail pass.'),
];

/** Runs `code` in the main window's page, where the preload's bridge is. */
const inPage = <T>(app: ElectronApplication, code: string, gesture = false): Promise<T> =>
  runInMainPage(app, code, gesture) as Promise<T>;

const status = (app: ElectronApplication) =>
  inPage<DesktopMeaningStatus | null>(app, 'window.penmossDesktop.meaning.status()');

/** Sends the notes as the page will: versions first, then the sections the service asks for. */
const send = (app: ElectronApplication, notes: readonly DesktopMeaningNote[]) =>
  inPage<string[]>(
    app,
    `(async (notes) => {
      const meaning = window.penmossDesktop.meaning;
      const need = await meaning.update('e2e', notes.map(({ id, version }) => ({ id, version })));
      await meaning.update('e2e', notes);
      return need;
    })(${JSON.stringify(notes)})`,
  );

const search = (app: ElectronApplication, query: string) =>
  inPage<{ answer: { floor: number; hits: Array<{ id: string }> } | null; ms: number }>(
    app,
    `(async (query) => {
      const started = performance.now();
      const answer = await window.penmossDesktop.meaning.search('e2e', query);
      return { answer, ms: performance.now() - started };
    })(${JSON.stringify(query)})`,
  );

/** Until a start of the service (`generation`) answers: the page sends its notes then. */
async function untilStarted(app: ElectronApplication, generation = 1): Promise<void> {
  await expect
    .poll(
      async () => {
        const now = await status(app);
        return now?.generation === generation && !['starting', 'restarting'].includes(now.state);
      },
      { timeout: 30_000 },
    )
    .toBe(true);
}

async function untilReady(
  app: ElectronApplication,
  generation = 1,
  notes = NOTES.length,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const now = await status(app);
        return now?.generation === generation && now.state === 'ready' ? now.indexed : -1;
      },
      { timeout: 60_000 },
    )
    .toBe(notes);
}

const pid = (app: ElectronApplication) =>
  app.evaluate(() =>
    (
      globalThis as unknown as { penmossDesktop: { meaningPid(): number | null } }
    ).penmossDesktop.meaningPid(),
  );

test('the service indexes what the page sends and answers by meaning, the page off the network', async () => {
  const home = meaningHome();
  const { app, page, errors } = await start(home);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await untilStarted(app);
  expect((await send(app, NOTES)).sort()).toEqual(['bread', 'trip', 'ups']);
  await untilReady(app);
  const times: number[] = [];
  for (const query of [
    'keep the computers running during a blackout',
    'baking bread at home',
    'temples and trains',
  ]) {
    const { answer, ms } = await search(app, query);
    times.push(ms);
    expect(answer?.floor).toBe(0.28);
    expect(answer?.hits[0]?.id).toBe(
      { 'keep the computers running during a blackout': 'ups', 'baking bread at home': 'bread' }[
        query
      ] ?? 'trip',
    );
  }
  // A1160: a query within 800 ms (the median, on a busy Mac).
  console.log(
    `[T76] meaning queries from the page: ${times.map((ms) => Math.round(ms)).join(', ')} ms`,
  );
  expect(times.sort((a, b) => a - b)[1]).toBeLessThan(800);
  // The vectors are in the shared cache, in the app's own segment (A1153).
  expect(readdirSync(vectorsDir(home, modelId(EMBEDDING_GEMMA)))).toContain('seg-app.bin');
  // Nothing the page asked for left the app's own origin.
  expect(requests.filter((url) => !/^(app:\/\/penmoss\/|data:|blob:)/.test(url))).toEqual([]);
  expect(errors).toEqual([]);
});

test('a crash is restarted, the page searching by words meanwhile', async () => {
  const { app } = await start(meaningHome());
  await untilStarted(app);
  await send(app, NOTES);
  await untilReady(app);
  const first = await pid(app);
  expect(first).not.toBeNull();
  process.kill(first!, 'SIGKILL');
  await expect.poll(async () => (await status(app))?.state).toBe('restarting');
  expect((await search(app, 'blackout')).answer).toBeNull();
  // Started again: a new generation, which has none of the notes, so the page sends them again.
  await untilStarted(app, 2);
  expect(await pid(app)).not.toBe(first);
  expect(await send(app, NOTES)).toHaveLength(3);
  await untilReady(app, 2);
  expect(
    (await search(app, 'keep the computers running during a blackout')).answer?.hits[0]?.id,
  ).toBe('ups');
});

/** The app's processes of this name: each one's id and memory (MB). */
const processesNamed = (app: ElectronApplication, name: string) =>
  app.evaluate(
    ({ app: electron }, wanted) =>
      electron
        .getAppMetrics()
        .filter((each) => each.name === wanted)
        .map((each) => ({ pid: each.pid, mb: Math.round(each.memory.workingSetSize / 1000) })),
    name,
  );

test('the model’s process is there only while meaning is used, and its memory goes with it (A2060)', async () => {
  const { app } = await start(meaningHome(), { PENMOSS_TEST_MEANING_REST_MS: '3000' });
  const model = () => processesNamed(app, 'Penmoss Semantic Search Model');
  const service = async () => (await processesNamed(app, 'Penmoss Semantic Search'))[0]!.mb;
  const question = 'keep the computers running during a blackout';
  await untilStarted(app);
  await untilReady(app, 1, 0);
  // Nothing to index: it was not started.
  expect(await model()).toEqual([]);
  await send(app, NOTES);
  await untilReady(app);
  const [working] = await model();
  expect(working!.mb).toBeGreaterThan(200);
  await expect.poll(model, { timeout: 30_000 }).toEqual([]);
  console.log(
    `[A2060] the model used ${working!.mb} MB; the service, resting: ${await service()} MB`,
  );
  expect(await service()).toBeLessThan(250);
  // Search opened: ready by the time the words are typed, and gone again after.
  await inPage(app, 'window.penmossDesktop.meaning.wake()');
  await expect.poll(async () => (await model()).length).toBe(1);
  const answered = await search(app, question);
  expect(answered.answer?.hits[0]?.id).toBe('ups');
  await expect.poll(model, { timeout: 30_000 }).toEqual([]);
  // From rest, a search waits for the model and answers; and one it was killed under starts it again.
  const cold = await search(app, question);
  console.log(`[A2060] a query from rest took ${Math.round(cold.ms)} ms`);
  expect(cold.answer?.hits[0]?.id).toBe('ups');
  const [running] = await model();
  process.kill(running!.pid, 'SIGKILL');
  await expect
    .poll(async () => (await search(app, question)).answer?.hits[0]?.id, { timeout: 30_000 })
    .toBe('ups');
  expect((await model())[0]!.pid).not.toBe(running!.pid);
  expect((await status(app))?.generation).toBe(1);
});

test('an agent’s penmoss mcp runs the model only while it is used, and leaves none behind (A2060)', async () => {
  const home = meaningHome();
  const gitconfig = join(home, 'gitconfig');
  writeFileSync(gitconfig, '[user]\n  name = Ryan\n  email = ryan@example.invalid\n');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PENMOSS_HOME: home,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    PENMOSS_ANALYTICS: 'off',
    PENMOSS_TEST_MEANING_REST_MS: '3000',
  };
  const electron = createRequire(import.meta.url)('electron') as unknown as string;
  const cli = (...args: string[]) => {
    const ran = spawnSync(electron, [DESKTOP, '--penmoss-cli', ...args], { env, encoding: 'utf8' });
    expect(ran.status, ran.stderr).toBe(0);
  };
  cli('notebook', 'add', `file://${bareRepository()}`, '--name', 'notes');
  for (const { title, sections } of NOTES) cli('new', title!, '--text', sections![0]!.text);

  const server = spawn(electron, [DESKTOP, '--penmoss-cli', 'mcp', '--notebook', 'notes'], { env });
  let out = '';
  let log = '';
  server.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
  server.stderr.on('data', (chunk: Buffer) => (log += chunk.toString()));
  /** The model's processes: Node services this server started, itself or through Chromium's zygote. */
  const models = () =>
    execFileSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => line.includes('node.mojom.NodeService') && line.includes('Penmoss CLI'))
      .map((line) => Number(line.trim().split(/\s+/)[0]));
  const before = models();
  const mine = () => models().filter((pid) => !before.includes(pid));
  let next = 1;
  const ask = async (method: string, params: object) => {
    const id = next++;
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    const reply = () =>
      out
        .split('\n')
        .filter(Boolean)
        .map(
          (line) => JSON.parse(line) as { id?: number; result?: { structuredContent?: unknown } },
        )
        .find((each) => each.id === id);
    await expect.poll(reply, { timeout: 60_000, message: log }).toBeTruthy();
    return reply()!.result!;
  };
  const byMeaning = async () => {
    const from = performance.now();
    const { structuredContent } = await ask('tools/call', {
      name: 'search_notes',
      arguments: { query: 'keep the computers running during a blackout', mode: 'semantic' },
    });
    const { results } = structuredContent as { results: { title: string }[] };
    console.log(`[A2060] an agent's search by meaning: ${Math.round(performance.now() - from)} ms`);
    return results[0]?.title;
  };
  try {
    await ask('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: '1' },
    });
    // It indexes the notes first: the model starts for them, and is gone once nothing needs it.
    await expect.poll(byMeaning, { timeout: 60_000 }).toBe('UPS shutdown');
    expect(mine()).toHaveLength(1);
    await expect.poll(mine, { timeout: 30_000 }).toEqual([]);
    expect(await byMeaning(), log).toBe('UPS shutdown');
    expect(mine()).toHaveLength(1);
    // The agent goes while the model is open: so does its process.
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.stdin.end();
    await exited;
    await expect.poll(mine, { timeout: 10_000 }).toEqual([]);
  } finally {
    server.kill('SIGKILL');
  }
});

test('Settings → Semantic Search: Off keeps the model, and Delete Model removes it and the vectors, after a click (A1158, A1566)', async () => {
  const home = meaningHome(true);
  const launched = await start(home);
  const { app, page } = launched;
  await untilStarted(app);
  // From a script, with no click or key press, nothing changes (before anything is typed: a key
  // press lets the page act for a few seconds after it).
  expect(await inPage(app, 'window.penmossDesktop.meaning.setEnabled(false)')).toBeNull();
  expect(await inPage(app, 'window.penmossDesktop.meaning.removeModel()')).toBeNull();
  // Settings needs a notebook (with none, the app shows its first-run screen).
  await gitNotebook(launched);
  await send(app, NOTES);
  // A notebook made on the first run starts with the two sample notes (PEN-211), which the page feeds
  // the service a few seconds after the notebook opens (T77): wait for it too, or a fast machine
  // reads 3 and a slow one 5.
  await untilReady(app, 1, NOTES.length + 2);
  // T78: the row says what meaning is doing; its switch turns it off.
  await go(page, '/settings/meaning');
  const row = page.getByTestId('meaning-settings');
  await expect(row.getByTestId('meaning-status')).toHaveText(
    'Ready: EmbeddingGemma 300M (219 MB), on this Mac. All 5 notes are indexed.',
  );
  // PEN-146, A1566: the switch is Semantic Search, the progress a real bar. Off stops it at once,
  // and search goes by words; the model stays.
  await expect(row.getByRole('switch', { name: 'Semantic Search' })).toBeChecked();
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  await row.getByTestId('meaning-enabled').click();
  await expect(row.getByTestId('meaning-status')).toHaveAttribute('data-state', 'off');
  await expect(row.getByTestId('meaning-enabled')).not.toBeChecked();
  expect(JSON.parse(readFileSync(join(home, 'meaning.json'), 'utf8'))).toEqual({ enabled: false });
  expect((await search(app, 'blackout')).answer).toBeNull();
  expect(existsSync(modelPaths(EMBEDDING_GEMMA, home).dir)).toBe(true);
  expect(existsSync(vectorsDir(home, modelId(EMBEDDING_GEMMA)))).toBe(true);
  // Delete Model… asks first, naming the size; nothing is removed until Delete Model.
  await expect(row.getByTestId('meaning-model-state')).toHaveText('EmbeddingGemma 300M · 219 MB');
  await row.getByTestId('meaning-delete-model').click();
  const ask = page.getByTestId('meaning-delete-ask');
  await expect(ask).toContainText('EmbeddingGemma 300M (219 MB) and the semantic index');
  await ask.getByTestId('meaning-delete-cancel').click();
  await expect(ask).toBeHidden();
  expect(existsSync(modelPaths(EMBEDDING_GEMMA, home).dir)).toBe(true);
  await row.getByTestId('meaning-delete-model').click();
  await page.getByTestId('meaning-delete-confirm').click();
  await expect(row.getByTestId('meaning-model-state')).toHaveText(
    'EmbeddingGemma 300M · Not Downloaded',
  );
  await expect(row.getByTestId('meaning-delete-model')).toHaveCount(0);
  expect(existsSync(modelPaths(EMBEDDING_GEMMA, home).dir)).toBe(false);
  expect(existsSync(vectorsDir(home, modelId(EMBEDDING_GEMMA)))).toBe(false);
  // On again: the model is gone and this service never downloads, so it says Not downloaded.
  await row.getByTestId('meaning-enabled').click();
  await expect(row.getByTestId('meaning-status')).toHaveAttribute('data-state', 'absent');
  await expect(row.getByTestId('meaning-status')).toContainText('Not downloaded.');
  await expect(row.getByTestId('meaning-enabled')).toBeChecked();
});

test('Settings → Semantic Search: Recreate Index rebuilds the vectors while on, and Delete Index removes them while off (A1595)', async () => {
  const home = meaningHome();
  const launched = await start(home);
  const { app, page } = launched;
  await untilStarted(app);
  // From a script, with no click or key press, nothing is deleted.
  expect(await inPage(app, 'window.penmossDesktop.meaning.removeIndex()')).toBeNull();
  await gitNotebook(launched);
  await send(app, NOTES);
  await untilReady(app, 1, NOTES.length + 2);
  const vectors = vectorsDir(home, modelId(EMBEDDING_GEMMA));
  const segment = join(vectors, 'seg-app.bin');
  expect(existsSync(segment)).toBe(true);
  const born = statSync(segment).birthtimeMs;
  await go(page, '/settings/meaning');
  const row = page.getByTestId('meaning-settings');
  const state = row.getByTestId('meaning-index-state');
  await expect(row.getByTestId('meaning-delete-model')).toHaveClass(/danger-fill/);
  // On: Recreate Index… alone, with the index's size on disk.
  await expect(state).toHaveText(/^[\d.,]+ (B|KB|MB) on this Mac, from your notes$/);
  await expect(row.getByTestId('meaning-recreate-index')).toBeVisible();
  await expect(row.getByTestId('meaning-delete-index')).toHaveCount(0);
  await row.getByTestId('meaning-recreate-index').click();
  const ask = page.getByTestId('meaning-index-ask');
  await expect(ask).toContainText('is deleted and built again from your notes');
  await ask.getByTestId('meaning-index-confirm').click();
  // The vectors are deleted and written again from the notes, the model kept.
  await expect.poll(async () => (await status(app))?.state, { timeout: 30_000 }).toBe('ready');
  await untilReady(app, 1, NOTES.length + 2);
  expect(existsSync(segment)).toBe(true);
  expect(statSync(segment).birthtimeMs).toBeGreaterThan(born);
  expect(
    (await search(app, 'keep the computers running during a blackout')).answer?.hits[0]?.id,
  ).toBe('ups');
  await expect(row.getByTestId('meaning-status')).toHaveText(
    'Ready: EmbeddingGemma 300M (219 MB), on this Mac. All 5 notes are indexed.',
  );
  await expect(state).toHaveText(/ on this Mac, from your notes$/);

  // Off: Delete Index… alone; it removes the vectors and keeps the model.
  await row.getByTestId('meaning-enabled').click();
  await expect(row.getByTestId('meaning-status')).toHaveAttribute('data-state', 'off');
  await expect(row.getByTestId('meaning-recreate-index')).toHaveCount(0);
  await row.getByTestId('meaning-delete-index').click();
  await expect(ask).toContainText('The model stays');
  await ask.getByTestId('meaning-index-cancel').click();
  await expect(ask).toBeHidden();
  expect(existsSync(segment)).toBe(true);
  await row.getByTestId('meaning-delete-index').click();
  await ask.getByTestId('meaning-index-confirm').click();
  await expect(state).toHaveText('No Index');
  await expect(row.getByTestId('meaning-delete-index')).toHaveCount(0);
  expect(existsSync(vectors)).toBe(false);
  expect(existsSync(modelPaths(EMBEDDING_GEMMA, home).dir)).toBe(true);
  await expect(row.getByTestId('meaning-model-state')).toHaveText('EmbeddingGemma 300M · 219 MB');
});

test('Settings → Semantic Search: a removed notebook leaves its count (A1373)', async () => {
  const launched = await start(meaningHome());
  const { app, page } = launched;
  await untilStarted(app);
  // Notes, made on the first run, starts with the sample notes; Recipes, made after, is empty and
  // keeps the app open once Notes goes. Three more notes stand for a notebook fed from elsewhere.
  await gitNotebook(launched, 'Notes');
  await gitNotebook(launched, 'Recipes');
  await send(app, NOTES);
  await untilReady(app, 1, NOTES.length + 2);
  await go(page, '/settings/meaning');
  const row = page.getByTestId('meaning-settings');
  await expect(row.getByTestId('meaning-status')).toHaveText(
    'Ready: EmbeddingGemma 300M (219 MB), on this Mac. All 5 notes are indexed.',
  );
  await page.waitForTimeout(1_500);

  // Remove Notes from this Mac (everything is pushed, so the owner check comes at once).
  answerChecks(launched, 'confirm');
  await go(page, '/settings/git-notebooks');
  const settings = page.getByTestId('git-notebooks-settings');
  const rows = settings.getByTestId('git-notebook-row');
  await expect(rows).toHaveCount(2);
  await rows.filter({ has: page.locator('.git-notebook-row-name', { hasText: /^Notes/ }) }).click();
  const card = page.getByTestId('git-notebook');
  await expect(card.getByTestId('settings-title')).toHaveText('Notes');
  await card.getByTestId('git-remove').click();
  // Should the sample notes not be pushed yet, it says so: push first, then remove.
  const confirm = card.getByTestId('git-remove-confirm');
  await expect
    .poll(async () => (await confirm.isVisible()) || (await rows.count()) === 1, {
      timeout: 30_000,
    })
    .toBe(true);
  if (await confirm.isVisible()) {
    await confirm.getByTestId('git-remove-push').click();
    await expect(card.getByTestId('git-status')).toHaveAttribute('data-phase', 'synced', {
      timeout: 30_000,
    });
    await card.getByTestId('git-remove').click();
  }
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await expect(rows.locator('.git-notebook-row-name')).toHaveText(/^Recipes/);

  // The service forgot it: its notes leave the count, in the service and on the page.
  await expect.poll(async () => (await status(app))?.total, { timeout: 30_000 }).toBe(3);
  await go(page, '/settings/meaning');
  await expect(row.getByTestId('meaning-status')).toHaveText(
    'Ready: EmbeddingGemma 300M (219 MB), on this Mac. All 3 notes are indexed.',
  );
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2_000);
  await expect(row.getByTestId('meaning-status')).toHaveText(
    'Ready: EmbeddingGemma 300M (219 MB), on this Mac. All 3 notes are indexed.',
  );
});
