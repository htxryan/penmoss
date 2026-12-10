import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  GitNotebookEngine,
  MemorySecrets,
  MemoryStorage,
  NotebookOps,
} from '@penmoss/git-notebook';
import { NodeGitTransport } from '@penmoss/git-notebook/node';
import { recordAgentSession, sessionKey } from '@penmoss/model/agent-sessions';
import {
  addComment,
  createNoteThread,
  readThread,
  readThreads,
  setThreadDelivery,
  type ThreadData,
} from '@penmoss/model/comments';
import { writeItemText } from '@penmoss/model/item';
import { expect, seeded, test, type GitHost, type Page } from './fixtures';
import { body, collectErrors, newNote } from './support/app';

// T60 (D50, A1060–A1065, A1070–A1074): Send to… in a git notebook. The agent here is a second
// clone of the notebook's bare repository, of kind agent, playing what the channel and the local
// MCP's tools write: its session entry in the WorkspaceDoc, then `sent`, a reply and `replied`.
// The page is the Mac app's (its engine syncs through the stand-in main process's git).

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
/**
 * Where screenshots go: the folder EVIDENCE_DIR names, else the test's output. Evidence goes
 * in the pull request or the issue, not the repository (A1478).
 */
const EVIDENCE_DIR = process.env['EVIDENCE_DIR'];
const DAY = 24 * 60 * 60_000;

/** The agent's own clone (T54): its own git directory and writer, of kind agent. */
async function agentClone(host: GitHost, remote: string, label: string) {
  const dir = mkdtempSync(join(host.root, 'agent-'));
  const transport = new NodeGitTransport({
    gitDir: join(dir, 'repo.git'),
    remote,
    branch: 'main',
    root: '',
    author: { name: label, email: 'agent@example.invalid' },
    env: host.env,
    sign: false,
  });
  await transport.init();
  const engine = await GitNotebookEngine.open({
    transport,
    storage: new MemoryStorage(),
    secrets: new MemorySecrets(),
    writer: { kind: 'agent', label },
  });
  await engine.sync();
  const writer = engine.writer!.id;
  return {
    engine,
    ops: new NotebookOps(engine),
    writer,
    author: { id: `agent:${writer}`, kind: 'agent', label } as const,
    /** Pulls, then the thread as the agent's clone has it. */
    async thread(noteId: string, threadId?: string): Promise<ThreadData | null> {
      await engine.sync();
      const doc = new NotebookOps(engine).note(noteId);
      if (!doc) return null;
      return threadId ? readThread(doc, threadId) : (readThreads(doc)[0] ?? null);
    },
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const popover = (page: Page) => page.getByTestId('comment-popover');
const panel = (page: Page) => page.getByTestId('comments-panel');

async function selectText(page: Page, text: string): Promise<void> {
  await expect(async () => {
    await body(page).evaluate((root, wanted) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(wanted) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        (root as HTMLElement).focus();
        return;
      }
      throw new Error(`no "${wanted}"`);
    }, text);
    await expect(page.getByTestId('selection-toolbar')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** Light and dark screenshots of `target`, into the evidence folder or the test's output. */
async function shoot(page: Page, target: ReturnType<Page['locator']>, name: string, dir: string) {
  mkdirSync(dir, { recursive: true });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // The theme follows the system (the default): one frame to repaint.
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    await target.screenshot({ path: join(dir, `${name}-${scheme}.png`), animations: 'disabled' });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('Send to… a Claude Code session through the repository: waiting, sent, replied (A1061, A1065)', async ({
  page,
  host,
  notebook,
}, info) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  const { remote } = seeded(notebook);
  const dir = EVIDENCE_DIR ?? info.outputPath('agent-comments');

  // The agent's channel lists its session (and an older one of the same agent) and pushes.
  const agent = await agentClone(host, remote, 'Claude Code');
  const name = 'mac:/src/penmoss';
  const key = await sessionKey(agent.writer, name);
  const label = 'Claude Code · penmoss';
  const now = Date.now();
  recordAgentSession(agent.ops.workspace, {
    key,
    writer: agent.writer,
    label,
    name,
    host: 'mac',
    lastSeen: now,
  });
  recordAgentSession(agent.ops.workspace, {
    key: await sessionKey(agent.writer, 'mac:/src/notes'),
    writer: agent.writer,
    label: 'Claude Code · notes',
    name: 'mac:/src/notes',
    host: 'mac',
    lastSeen: now - 2 * DAY,
  });
  await agent.engine.sync();

  await page.goto('/');
  const id = await newNote(page, `Ask Claude ${RUN}`, 'The garden plan needs work.');

  // A new thread sent as it is written: the picker lists the running session first.
  await selectText(page, 'garden plan');
  await page.getByTestId('selection-toolbar').getByRole('button', { name: 'Comment' }).click();
  const draft = popover(page).getByTestId('comment-draft');
  const picker = draft.getByTestId('comment-new-send-to');
  await expect(picker.locator('optgroup[label="Running"] option')).toHaveText([label], {
    timeout: 30_000,
  });
  await expect(picker.locator('optgroup[label="Not running"] option')).toHaveText([
    /^Claude Code · notes \(last seen .+\)$/,
  ]);
  await page.getByTestId('comment-new').fill('Which tomatoes should I plant?');
  await picker.selectOption(key);
  await shoot(page, popover(page), 'send-to-picker', dir);
  // The picker's list, which a screenshot of the native popup cannot show: drawn open in place.
  await picker.evaluate((select) => {
    (select as HTMLSelectElement).size = 6;
    (select as HTMLSelectElement).style.height = 'auto';
  });
  await shoot(page, popover(page), 'send-to-picker-list', dir);
  await picker.evaluate((select) => {
    (select as HTMLSelectElement).size = 0;
    (select as HTMLSelectElement).style.height = '';
  });
  await page.getByTestId('comment-new-send').click();
  const sentAt = Date.now();

  // Waiting, and pushed at once: the agent's clone has it well before the 12 s push delay.
  await page.getByTestId('note-tab-comments').click();
  const thread = panel(page).getByTestId('comment-thread');
  await expect(thread.getByTestId('comment-delivery')).toHaveText(`Waiting for ${label}`);
  await expect
    .poll(async () => (await agent.thread(id))?.delivery?.state ?? null, {
      timeout: 9_000,
      intervals: [500],
    })
    .toBe('waiting');
  expect(Date.now() - sentAt).toBeLessThan(12_000);
  const theirs = (await agent.thread(id))!;
  expect(theirs.target).toEqual({ writer: agent.writer, session: key, label });
  expect(theirs.delivery).toMatchObject({ commentId: theirs.comments[0]!.id, session: key });

  // The channel notified Claude Code: `sent`, pushed. The Mac pulls every 10 s after a Send to,
  // not once a minute, so it shows within 15 s.
  const doc = () => agent.ops.note(id)!;
  setThreadDelivery(doc(), theirs.id, { ...theirs.delivery!, state: 'sent', at: Date.now() });
  await agent.engine.sync();
  await expect(thread.getByTestId('comment-delivery')).toHaveText(`Sent to ${label}`, {
    timeout: 15_000,
  });

  // Claude reads it (seen), then replies (replied), each pushed at once.
  setThreadDelivery(doc(), theirs.id, { ...theirs.delivery!, state: 'seen', at: Date.now() });
  await agent.engine.sync();
  await expect(thread.getByTestId('comment-delivery')).toHaveText('Seen', { timeout: 15_000 });
  addComment(doc(), theirs.id, {
    id: `reply-${RUN}`,
    author: agent.author,
    body: 'Brandywine and Sungold: one slicer, one cherry.',
    at: Date.now(),
  });
  setThreadDelivery(doc(), theirs.id, { ...theirs.delivery!, state: 'replied', at: Date.now() });
  await agent.engine.sync();
  await expect(thread.getByTestId('comment-delivery')).toHaveText('Replied', { timeout: 15_000 });
  await expect(thread.getByTestId('comment-author').nth(1)).toHaveText('✦ Claude Code');
  await expect(thread.getByTestId('comment-body').nth(1)).toHaveText(
    'Brandywine and Sungold: one slicer, one cherry.',
  );
  await shoot(page, thread, 'replied-thread', dir);

  // Ryan answers in the thread: it waits again, for that comment, and goes at once.
  // It is the thread picked in the list (the one just written), so its reply field is there.
  await thread.getByTestId('comment-reply').fill('Thanks, both then.');
  await thread.getByTestId('comment-reply-send').click();
  await expect(
    panel(page).getByTestId('comment-thread').getByTestId('comment-delivery'),
  ).toHaveText(`Waiting for ${label}`);
  await expect
    .poll(
      async () => {
        const now = await agent.thread(id);
        const last = now?.comments.at(-1);
        // Waiting for the comment Ryan just wrote, not for his first.
        return now?.delivery?.state === 'waiting' && now.delivery.commentId === last?.id
          ? last.body
          : null;
      },
      { timeout: 9_000, intervals: [500] },
    )
    .toBe('Thanks, both then.');
  expect(errors).toEqual([]);
  agent.close();
});

test('a thread waiting for a session gone a week fails when shown, and Send to again (A1062)', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const { remote } = seeded(notebook);
  const agent = await agentClone(host, remote, 'Claude Code');
  const now = Date.now();
  const running = await sessionKey(agent.writer, 'mac:/src/penmoss');
  const away = await sessionKey(agent.writer, 'mac:/old');
  recordAgentSession(agent.ops.workspace, {
    key: running,
    writer: agent.writer,
    label: 'Claude Code · penmoss',
    name: 'mac:/src/penmoss',
    host: 'mac',
    lastSeen: now,
  });
  recordAgentSession(agent.ops.workspace, {
    key: away,
    writer: agent.writer,
    label: 'Claude Code · old',
    name: 'mac:/old',
    host: 'mac',
    lastSeen: now - 8 * DAY,
  });
  // A note with a thread another device sent to the old session, still waiting.
  const id = agent.ops.createNote({ title: `Gone ${RUN}`, markdown: 'Some text.' });
  const note = agent.ops.note(id)!;
  createNoteThread(note, {
    id: `thread-${RUN}`,
    author: { id: 'device:pixel', kind: 'device', label: 'Pixel' },
    at: now - 8 * DAY,
    comment: { id: `c-${RUN}`, body: 'Still there?' },
    target: { writer: agent.writer, session: away, label: 'Claude Code · old' },
  });
  setThreadDelivery(note, `thread-${RUN}`, {
    state: 'waiting',
    commentId: `c-${RUN}`,
    session: away,
    at: now - 8 * DAY,
  });
  await agent.engine.sync();

  await page.goto(`/notes/${id}`);
  await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
    timeout: 30_000,
  });
  if (!(await panel(page).isVisible())) await page.getByTestId('note-tab-comments').click();
  const thread = panel(page).getByTestId('comment-thread');
  await expect(thread.getByTestId('comment-delivery')).toContainText(
    'Not sent: the session is gone',
  );
  await thread.getByTestId('comment-send-again').click();
  const picker = thread.getByTestId('comment-send-to');
  await expect(picker).toBeFocused();
  await expect(picker.locator('optgroup[label="Running"] option')).toHaveText([
    'Claude Code · penmoss',
  ]);
  await picker.selectOption(running);
  await expect(thread.getByTestId('comment-delivery')).toHaveText(
    'Waiting for Claude Code · penmoss',
  );
  await expect
    .poll(async () => (await agent.thread(id, `thread-${RUN}`))?.target?.session ?? null, {
      timeout: 9_000,
      intervals: [500],
    })
    .toBe(running);
  expect((await agent.thread(id, `thread-${RUN}`))?.delivery?.state).toBe('waiting');
  expect(errors).toEqual([]);
  agent.close();
});

test('New Page… describes a page to an agent, which builds it while the page shows (A1874)', async ({
  page,
  host,
  notebook,
}) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  const { remote } = seeded(notebook);
  const agent = await agentClone(host, remote, 'Claude Code');
  const name = 'mac:/src/pages';
  const key = await sessionKey(agent.writer, name);
  const label = 'Claude Code · pages';
  recordAgentSession(agent.ops.workspace, {
    key,
    writer: agent.writer,
    label,
    name,
    host: 'mac',
    lastSeen: Date.now(),
  });
  await agent.engine.sync();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const head = page.locator('.sb-source > .sb-section-head').first();
  await head.hover();
  await head.getByTestId('notebook-more').click();
  await page.getByTestId('notebook-more-new-page').click();
  const dialog = page.getByRole('dialog', { name: 'New Page' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill(`Weather ${RUN}`);
  await dialog
    .getByRole('textbox', { name: 'Describe It' })
    .fill('A five-day weather forecast for Austin.');
  const picker = dialog.getByTestId('new-item-send-to');
  await expect(picker.locator('optgroup[label="Running"] option')).toHaveText([label], {
    timeout: 30_000,
  });
  await picker.selectOption(key);
  await dialog.getByRole('button', { name: 'Create Page' }).click();
  const item = page.getByTestId('plugin-item');
  await expect(item.getByRole('heading', { name: `Weather ${RUN}` })).toBeVisible();
  const id = decodeURIComponent(new URL(page.url()).pathname.split('/').pop()!);

  // The agent gets what was described, sent to its session, on the page as a whole.
  await expect
    .poll(async () => (await agent.thread(id))?.comments[0]?.body ?? null, {
      timeout: 30_000,
      intervals: [500],
    })
    .toBe('A five-day weather forecast for Austin.');
  const theirs = (await agent.thread(id))!;
  expect(theirs.target).toEqual({ writer: agent.writer, session: key, label });
  expect(theirs.delivery?.state).toBe('waiting');

  // It builds the page; the preview shows what it wrote once the Mac pulls it.
  writeItemText(agent.ops.note(id)!, 'index.html', '<h1>Austin</h1><p id="days">5 days</p>');
  await agent.engine.sync();
  const shown = page
    .frameLocator('[data-testid="plugin-frame"]')
    .frameLocator('[data-testid="page-frame"] >> nth=-1');
  await expect(shown.getByRole('heading', { name: 'Austin' })).toBeVisible({ timeout: 30_000 });

  // The page's Chat (PEN-333) is that thread: the description, then the agent's answer.
  await page.getByTestId('note-tab-panel:chat').click();
  const chat = page.getByTestId('page-chat');
  await expect(chat.getByTestId('page-chat-send-to')).toHaveValue(key);
  await expect(chat.getByTestId('page-chat-message')).toHaveText([
    /A five-day weather forecast for Austin\./,
  ]);
  addComment(agent.ops.note(id)!, theirs.id, {
    id: `chat-${RUN}`,
    author: agent.author,
    body: 'Built it: five days, from Open-Meteo.',
    at: Date.now(),
  });
  setThreadDelivery(agent.ops.note(id)!, theirs.id, {
    ...theirs.delivery!,
    state: 'replied',
    at: Date.now(),
  });
  await agent.engine.sync();
  const messages = chat.getByTestId('page-chat-message');
  await expect(messages).toHaveCount(2, { timeout: 30_000 });
  await expect(messages.nth(1)).toHaveAttribute('data-author', 'agent');
  await expect(messages.nth(1)).toContainText('✦ Claude Code');
  await expect(messages.nth(1)).toContainText('Built it: five days, from Open-Meteo.');
  // A message from the chat reaches the session as a reply, waiting for it.
  await chat.getByTestId('page-chat-composer').fill('Make it seven days.');
  await chat.getByTestId('page-chat-composer').press('ControlOrMeta+Enter');
  await expect(messages).toHaveCount(3);
  await expect(chat.getByTestId('page-chat-delivery')).toHaveText(`Waiting for ${label}`);
  await expect
    .poll(async () => (await agent.thread(id, theirs.id))?.comments.at(-1)?.body ?? null, {
      timeout: 30_000,
      intervals: [500],
    })
    .toBe('Make it seven days.');
  if (EVIDENCE_DIR) await page.screenshot({ path: join(EVIDENCE_DIR, 'page-chat.png') });
  // New Chat starts again: the old thread is resolved, still in Comments.
  await chat.getByTestId('page-chat-new').click();
  await expect(chat.getByTestId('page-chat-empty')).toBeVisible();
  await expect(chat.getByTestId('page-chat-send-to')).toHaveValue('');
  expect(errors).toEqual([]);
  agent.close();
});
