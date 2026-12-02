/**
 * The browser app's suite's world (PEN-20): a notebook another device pushed a month ago, GitHub
 * faked over it, this relay under `wrangler dev` pointed at that GitHub, and the relay set up
 * through its own /setup page, as its owner would. Each run starts from nothing.
 */
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { request } from '@playwright/test';
import {
  relayE2eGitHubPort,
  relayE2eInspectorPort,
  relayE2ePort,
} from '../../../../scripts/checkout-ports.mjs';
import { testNotebook } from '../../../../packages/git-notebook/test/support/notebooks';
import { FakeGitHubServer, OWNER } from './fake-github';
import { seedNotebook } from './seed';

const relayDir = resolve(import.meta.dirname, '../..');

async function waitFor(url: string, child: ChildProcess, log: () => string): Promise<void> {
  const until = Date.now() + 90_000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`wrangler dev stopped:\n${log()}`);
    const ok = await fetch(url).then(
      (response) => response.status < 500,
      () => false,
    );
    if (ok) return;
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`wrangler dev never answered at ${url}:\n${log()}`);
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  // A ULID, as every notebook's id is (the test notebook's default isn't one).
  const notebook = testNotebook({ name: 'Personal', id: '01JBN0TEBK0000000000000001' });
  const mac = await notebook.open('Mac', { create: true });
  seedNotebook(mac.ops);
  await mac.engine.sync();

  const github = new FakeGitHubServer(notebook.remote, notebook.branch);
  const githubOrigin = await github.start(relayE2eGitHubPort());

  if (process.env['PENMOSS_RELAY_E2E_SKIP_BUILD'] !== '1') {
    execFileSync('node', ['scripts/build.mjs', 'app'], { cwd: relayDir, stdio: 'inherit' });
  }

  const port = relayE2ePort();
  const persist = mkdtempSync(join(tmpdir(), 'penmoss-relay-e2e-'));
  let output = '';
  const relay = spawn(
    'pnpm',
    [
      'exec',
      'wrangler',
      'dev',
      '--local',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--inspector-port',
      String(relayE2eInspectorPort()),
      '--persist-to',
      persist,
      '--var',
      `OWNER_GITHUB_LOGIN:${OWNER}`,
      '--var',
      `GITHUB_API:${githubOrigin}`,
      '--var',
      `GITHUB_WEB:${githubOrigin}`,
      // Web clips may reach the suite's fixture site on this computer (PEN-213, A1765).
      '--var',
      'PENMOSS_TEST_CLIP_LOCAL:1',
    ],
    {
      cwd: relayDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CI: '1' },
      // Its own process group, so stopping it stops workerd under it too.
      detached: true,
    },
  );
  relay.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  relay.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const origin = `http://localhost:${port}`;
  const stop = async () => {
    if (relay.pid) {
      try {
        process.kill(-relay.pid, 'SIGTERM');
      } catch {
        // Gone already.
      }
    }
    if (process.env['PENMOSS_RELAY_E2E_LOG'] === '1') {
      console.log(`GitHub calls:\n${github.calls.join('\n')}\nRelay:\n${output}`);
    }
    await github.stop();
    rmSync(persist, { recursive: true, force: true });
  };
  try {
    await waitFor(`${origin}/setup`, relay, () => output);
    // Set up, as the owner does: Create GitHub App… posts the manifest to GitHub, which sends
    // the browser back with a code the relay turns into its App.
    const api = await request.newContext({ baseURL: origin });
    const page = await api.get('/setup');
    const form =
      /<form method="post" action="([^"]+)"><input type="hidden" name="manifest" value="([^"]+)"/.exec(
        await page.text(),
      );
    if (!form) throw new Error('The setup page has no Create GitHub App… form');
    const unescape = (text: string) =>
      text
        .replaceAll('&quot;', '"')
        .replaceAll('&#39;', "'")
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
    const made = await api.post(unescape(form[1]!), {
      form: { manifest: unescape(form[2]!) },
      maxRedirects: 5,
    });
    if (!(await made.text()).includes('This relay has its GitHub App')) {
      throw new Error(`Setup didn't finish: ${made.status()} ${made.url()}\n${output}`);
    }
    await api.dispose();
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}
