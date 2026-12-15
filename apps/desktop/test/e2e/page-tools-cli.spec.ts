import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { bareRepository, dataDir, DESKTOP, removeDataDirs } from './support';

// PEN-335 in the Mac app's binary, as agents run it (`--penmoss-cli mcp`): check_page runs in
// QuickJS, whose WebAssembly the bundle now carries beside it, and preview_page runs a page in an
// offscreen window (never on screen) and answers with its script errors, the addresses it asked
// for outside itself (refused), and a screenshot.

const ELECTRON = createRequire(import.meta.url)('electron') as unknown as string;

test.afterAll(() => removeDataDirs());

/** A PNG's size, colour type and top-left pixel: the first row's first pixel is stored as is. */
function png(base64: string) {
  const bytes = Buffer.from(base64, 'base64');
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const colour = bytes[25];
  const chunks: Buffer[] = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    if (type === 'IDAT') chunks.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  return { width, height, colour, first: [...raw.subarray(1, 5)] };
}

test('check_page runs in the bundle, and preview_page shows a page with its errors (PEN-335)', () => {
  test.setTimeout(240_000);
  const root = dataDir();
  const gitconfig = join(root, 'gitconfig');
  writeFileSync(
    gitconfig,
    '[user]\n  name = Ryan on the Mac\n  email = ryan@example.invalid\n[commit]\n  gpgSign = false\n',
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PENMOSS_HOME: join(root, 'penmoss'),
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    PENMOSS_ANALYTICS: 'off',
  };
  const cli = (args: readonly string[], input?: string) =>
    spawnSync(ELECTRON, [DESKTOP, '--penmoss-cli', ...args], {
      env,
      encoding: 'utf8',
      timeout: 120_000,
      ...(input === undefined ? {} : { input }),
    });
  const added = cli(['notebook', 'add', `file://${bareRepository()}`, '--name', 'notes']);
  expect(added.status, added.stderr).toBe(0);
  const made = cli(['page', 'new', 'Board']);
  expect(made.status, made.stderr).toBe(0);
  const id = /[0-9A-HJKMNP-TV-Z]{26}/.exec(made.stdout)?.[0];
  expect(id, made.stdout).toBeTruthy();

  const page = {
    'index.html':
      '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head>' +
      '<body><h1>Noughts and Crosses</h1><img src="https://example.com/x.png">' +
      '<script src="app.js"></script></body></html>',
    'style.css': 'html, body { margin: 0; background: #ff0000; height: 100%; }',
    'app.js': 'console.log("ready");\nboard.render();\n',
  };
  const requests = [
    {
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'claude-code', version: '1' },
      },
    },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'read_page', arguments: { id } } },
    {
      id: 4,
      method: 'tools/call',
      params: { name: 'write_page_files', arguments: { id, files: page, baseVersion: -1 } },
    },
    { id: 5, method: 'tools/call', params: { name: 'check_page', arguments: { id } } },
    {
      id: 6,
      method: 'tools/call',
      params: { name: 'preview_page', arguments: { id, width: 640, height: 480, waitMs: 300 } },
    },
  ];
  // The write needs read_page's baseVersion: two runs of the server, the second with it.
  const serve = (list: readonly object[]) => {
    const served = cli(
      ['mcp', '--notebook', 'notes'],
      list.map((each) => `${JSON.stringify({ jsonrpc: '2.0', ...each })}\n`).join(''),
    );
    expect(served.status, served.stderr).toBe(0);
    return new Map(
      served.stdout
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { id?: number; result?: Record<string, unknown> })
        .filter((reply) => typeof reply.id === 'number')
        .map((reply) => [reply.id!, reply.result!]),
    );
  };
  const first = serve(requests.slice(0, 3));
  const names = (first.get(2)!['tools'] as { name: string }[]).map((tool) => tool.name);
  expect(names).toEqual(
    expect.arrayContaining(['read_page', 'write_page_files', 'check_page', 'preview_page']),
  );
  const base = (first.get(3)!['structuredContent'] as { baseVersion: number }).baseVersion;
  expect(typeof base).toBe('number');

  const replies = serve([
    requests[0]!,
    {
      ...requests[3]!,
      params: { name: 'write_page_files', arguments: { id, files: page, baseVersion: base } },
    },
    ...requests.slice(4),
  ]);
  expect(replies.get(4)!['isError']).toBeFalsy();

  // check_page ran in QuickJS: its own words, not the fallback's.
  const checked = replies.get(5)!;
  expect(checked['isError'], JSON.stringify(checked)).toBeFalsy();
  expect(JSON.stringify(checked)).not.toContain('couldn’t run here');

  // preview_page: the script's error, the address it was refused, and a picture of the page.
  const preview = replies.get(6)!;
  expect(preview['isError'], JSON.stringify(preview).slice(0, 2000)).toBeFalsy();
  const data = preview['structuredContent'] as { errors: string[]; blocked: string[] };
  expect(data.errors.join('\n')).toMatch(/board is not defined/);
  expect(data.blocked).toContain('https://example.com/x.png');
  const image = (preview['content'] as { type: string; data?: string; mimeType?: string }[]).find(
    (each) => each.type === 'image',
  );
  expect(image?.mimeType).toBe('image/png');
  const shown = png(image!.data!);
  // Its size in device pixels (a Retina screen doubles it), and the page's red background.
  expect(shown.width / shown.height).toBeCloseTo(640 / 480, 1);
  expect(shown.width).toBeGreaterThanOrEqual(640);
  // RGB or RGBA: either way its first pixel's first three bytes are its colour.
  expect([2, 6]).toContain(shown.colour);
  expect(shown.first.slice(0, 3)).toEqual([255, 0, 0]);
});

test('read_page_data, write_page_data, and preview_page run a stateful React/JSX page in dark theme (PEN-342)', () => {
  test.setTimeout(240_000);
  const root = dataDir();
  const gitconfig = join(root, 'gitconfig');
  writeFileSync(
    gitconfig,
    '[user]\n  name = Ryan on the Mac\n  email = ryan@example.invalid\n[commit]\n  gpgSign = false\n',
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PENMOSS_HOME: join(root, 'penmoss'),
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    PENMOSS_ANALYTICS: 'off',
  };
  const cli = (args: readonly string[], input?: string) =>
    spawnSync(ELECTRON, [DESKTOP, '--penmoss-cli', ...args], {
      env,
      encoding: 'utf8',
      timeout: 120_000,
      ...(input === undefined ? {} : { input }),
    });
  expect(cli(['notebook', 'add', `file://${bareRepository()}`, '--name', 'notes']).status).toBe(0);
  const made = cli(['page', 'new', 'JSX Tracker']);
  expect(made.status, made.stderr).toBe(0);
  const id = /[0-9A-HJKMNP-TV-Z]{26}/.exec(made.stdout)?.[0];
  expect(id, made.stdout).toBeTruthy();

  const serve = (list: readonly object[]) => {
    const served = cli(
      ['mcp', '--notebook', 'notes'],
      list.map((each) => `${JSON.stringify({ jsonrpc: '2.0', ...each })}\n`).join(''),
    );
    expect(served.status, served.stderr).toBe(0);
    return new Map(
      served.stdout
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { id?: number; result?: Record<string, unknown> })
        .filter((reply) => typeof reply.id === 'number')
        .map((reply) => [reply.id!, reply.result!]),
    );
  };
  const init = {
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'claude-code', version: '1' },
    },
  };
  const first = serve([
    init,
    { id: 2, method: 'tools/call', params: { name: 'read_page', arguments: { id } } },
  ]);
  const base = (first.get(2)!['structuredContent'] as { baseVersion: number }).baseVersion;

  const jsxFiles = {
    'page.json': JSON.stringify({ entry: 'App.jsx' }),
    'App.jsx': [
      'import React, { useEffect, useState } from "react";',
      'export default function App() {',
      '  const [label, setLabel] = useState("loading");',
      '  useEffect(() => {',
      '    window.storage.get("greeting").then((r) => setLabel(r ? r.value : "none"));',
      '  }, []);',
      '  return <main style={{ minHeight: "100vh", background: "#001122", color: "#fff" }}><h1>{label}</h1></main>;',
      '}',
    ].join('\n'),
  };

  const replies = serve([
    init,
    {
      id: 2,
      method: 'tools/call',
      params: { name: 'write_page_files', arguments: { id, files: jsxFiles, baseVersion: base } },
    },
    {
      id: 3,
      method: 'tools/call',
      params: { name: 'write_page_data', arguments: { id, set: { greeting: 'Hello Artifact' } } },
    },
    {
      id: 4,
      method: 'tools/call',
      params: { name: 'read_page_data', arguments: { id } },
    },
    {
      id: 5,
      method: 'tools/call',
      params: {
        name: 'preview_page',
        arguments: { id, width: 640, height: 480, waitMs: 600, theme: 'dark' },
      },
    },
  ]);

  expect(replies.get(2)!['isError']).toBeFalsy();
  expect(replies.get(3)!['isError']).toBeFalsy();
  const readData = replies.get(4)!['structuredContent'] as { kv: Record<string, unknown> };
  expect(readData.kv).toEqual({ greeting: 'Hello Artifact' });

  const preview = replies.get(5)!;
  expect(preview['isError'], JSON.stringify(preview).slice(0, 2000)).toBeFalsy();
  const data = preview['structuredContent'] as { errors: string[]; blocked: string[] };
  expect(data.errors).toEqual([]);
  const image = (preview['content'] as { type: string; data?: string; mimeType?: string }[]).find(
    (each) => each.type === 'image',
  );
  expect(image?.mimeType).toBe('image/png');
  const shown = png(image!.data!);
  expect(shown.first.slice(0, 3)).toEqual([0, 17, 34]);
});
