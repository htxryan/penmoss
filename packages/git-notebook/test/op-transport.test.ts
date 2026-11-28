/**
 * Transport calls run elsewhere (PEN-198): the wire that carries them as bytes, the host's checks
 * (`runTransportOp`), and an engine whose every git call crosses that wire to a GitHub transport,
 * as a browser's does through the relay. History's `readDir` on GitHub reads only the note's
 * directory, and gives the same versions as git does.
 */
import { readTitle } from '@penmoss/model/note';
import { NOTE_ROOT } from '@penmoss/model/replica';
import * as Y from '@y/y';
import { describe, expect, it } from 'vitest';
import {
  GitNotebookEngine,
  GitTransportError,
  MemorySecrets,
  MemoryStorage,
  NotebookHistory,
  NotebookOps,
  type GitTransport,
} from '../src';
import { GitHubTransport } from '../src/github';
import {
  OpTransport,
  isTransportOp,
  opRefusal,
  runTransportOp,
  type OpAnswer,
} from '../src/op-transport';
import { WireError, decodeWire, encodeWire } from '../src/wire';
import { FAKE_API, FAKE_REPO, FAKE_TOKEN, fakeGitHub } from './support/fake-github';
import { testNotebook, titles } from './support/notebooks';

const encoder = new TextEncoder();

/** A browser's engine and the relay between it and GitHub, every call through the wire. */
function overTheWire(
  nb: ReturnType<typeof testNotebook>,
  root: string,
): { transport: OpTransport; github: GitHubTransport; bodies: Uint8Array[] } {
  const fake = fakeGitHub(nb.remote);
  const github = new GitHubTransport({
    repository: FAKE_REPO,
    branch: 'main',
    root,
    token: () => Promise.resolve(FAKE_TOKEN),
    author: { name: 'Ryan', email: 'ryan@example.com' },
    api: FAKE_API,
    fetch: fake.fetch,
  });
  const bodies: Uint8Array[] = [];
  const host = async (body: Uint8Array): Promise<Uint8Array> => {
    const { op, args } = decodeWire(body) as { op: unknown; args: unknown[] };
    let answer: OpAnswer;
    try {
      if (!isTransportOp(op)) throw new GitTransportError('git', 'Not a transport call.');
      answer = { ok: true, value: await runTransportOp(github, op, args) };
    } catch (error) {
      answer = { ok: false, error: opRefusal(error) };
    }
    const out = encodeWire(answer);
    bodies.push(out);
    return out;
  };
  const transport = new OpTransport(
    async (op, args) => decodeWire(await host(encodeWire({ op, args }))) as OpAnswer,
    root,
  );
  return { transport, github, bodies };
}

describe('the wire', () => {
  it('carries bytes as bytes, in any place in a value', () => {
    const value = {
      op: 'commit',
      args: [
        'a'.repeat(40),
        [
          ['notes/a.md', encoder.encode('# A\n')],
          ['notes/b.bin', new Uint8Array([0, 255, 7])],
          ['notes/gone.md', null],
        ],
        'message',
      ],
      empty: new Uint8Array(0),
    };
    const body = encodeWire(value);
    expect(decodeWire(body)).toEqual(value);
    // The bytes are carried once, after the JSON, not as text.
    expect(body.byteLength).toBeLessThan(JSON.stringify(value).length + 40);
  });

  it('refuses a body it did not write, a span out of range, and a value that fakes one', () => {
    expect(() => decodeWire(encoder.encode('{"op":"fetch"}'))).toThrow(WireError);
    const body = encodeWire({ bytes: new Uint8Array(4) });
    expect(() => decodeWire(body.subarray(0, body.byteLength - 2))).toThrow(WireError);
    expect(() => encodeWire({ sneaky: { $bytes: [0, 1] } })).toThrow(WireError);
  });
});

describe('the host’s checks', () => {
  const nothing = {} as GitTransport;
  it('refuses arguments a call does not take, before the transport sees them', async () => {
    await expect(runTransportOp(nothing, 'list', ['HEAD'])).rejects.toThrow('Not a commit id.');
    await expect(runTransportOp(nothing, 'read', ['a'.repeat(40), 'x'])).rejects.toThrow(
      'Not a list of paths.',
    );
    await expect(
      runTransportOp(nothing, 'commit', [null, [['a.md', 'text']], 'm']),
    ).rejects.toThrow('Not file bytes.');
    expect(isTransportOp('remoteHead')).toBe(false);
    expect(isTransportOp('constructor')).toBe(false);
  });

  it('sends back git’s own refusal with its code, and anything else as git', () => {
    expect(opRefusal(new GitTransportError('auth', 'No.', 'remote: no'))).toEqual({
      code: 'auth',
      message: 'No.',
      hostMessage: 'remote: no',
    });
    expect(opRefusal(new Error('boom'))).toEqual({ code: 'git', message: 'boom' });
  });
});

describe('an engine whose git calls cross the wire to GitHub', () => {
  it('opens, edits, pushes and pulls as one on GitHub directly does', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    const fromMac = mac.ops.createNote({ title: 'From the Mac', markdown: 'typed there' });
    for (let i = 0; i < 40; i++) mac.ops.createNote({ title: `Note ${i}`, markdown: `body ${i}` });
    await mac.engine.sync();

    const { transport, github, bodies } = overTheWire(nb, 'notes/');
    const browser = await GitNotebookEngine.open({
      transport,
      storage: new MemoryStorage(),
      secrets: new MemorySecrets(),
      writer: { kind: 'device', label: 'Chrome on Windows' },
      clock: nb.clock,
      newId: nb.newId,
    });
    await browser.sync();
    const ops = new NotebookOps(browser, nb.clock, nb.newId);
    expect(readTitle(ops.requireNote(fromMac))).toBe('From the Mac');
    // The first read took the notebook from one tarball, on the host.
    expect(github.stats.tarballs).toBe(1);
    expect(github.stats.requests).toBeLessThan(20);

    nb.tick();
    ops.createNote({ title: 'From the browser', markdown: 'typed here' });
    mac.ops.createNote({ title: 'Meanwhile on the Mac', markdown: 'also' });
    await browser.sync();
    await mac.engine.sync();
    await browser.sync();
    expect(titles(mac)).toContain('From the browser');
    expect(titles({ engine: browser } as unknown as Parameters<typeof titles>[0])).toContain(
      'Meanwhile on the Mac',
    );
    // The browser's commits name its writer.
    const log = await github.log({ limit: 5 });
    expect(log.some((commit) => commit.message.includes('(device "Chrome on Windows")'))).toBe(
      true,
    );
    // Nothing secret ever crossed back.
    const decoder = new TextDecoder();
    for (const body of bodies) expect(decoder.decode(body)).not.toContain(FAKE_TOKEN);
  });

  it('brings GitHub’s refusals back as the engine’s own errors', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const { transport } = overTheWire(nb, 'notes/');
    const error = await transport
      .list('f'.repeat(40))
      .then(() => null)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(GitTransportError);
    expect((error as GitTransportError).code).toBe('not_found');
  });
});

describe('History on GitHub (readDir)', () => {
  it('reads only the note’s directory, each blob once, with the versions git gives', async () => {
    const nb = testNotebook({ dir: 'notes' });
    const mac = await nb.open('Mac', { create: true });
    const id = mac.ops.createNote({ title: 'Plan', markdown: 'one' });
    await mac.engine.sync();
    for (const text of ['two', 'three', 'four']) {
      nb.tick();
      const doc = mac.engine.replica.note(id)!;
      doc.transact(() => {
        const p = new Y.Node('paragraph');
        doc.get(NOTE_ROOT).insert(doc.get(NOTE_ROOT).length, [p]);
        p.insert(0, text);
      });
      await mac.engine.sync();
    }
    const fake = fakeGitHub(nb.remote);
    const github = new GitHubTransport({
      repository: FAKE_REPO,
      branch: 'main',
      root: 'notes/',
      token: () => Promise.resolve(FAKE_TOKEN),
      author: { name: 'Ryan', email: 'ryan@example.com' },
      api: FAKE_API,
      fetch: fake.fetch,
    });
    const fromGit = await new NotebookHistory(mac.engine.transport, mac.engine.layout).history(id);
    fake.calls.length = 0;
    const fromGitHub = await new NotebookHistory(github, mac.engine.layout).history(id);
    expect(fromGitHub.versions.map((v) => [v.id, v.summary])).toEqual(
      fromGit.versions.map((v) => [v.id, v.summary]),
    );
    expect(fake.calls.some((call) => call.includes('recursive'))).toBe(false);
    expect(fake.calls.filter((call) => call.includes('/contents/')).length).toBeGreaterThan(0);
    await expect(github.readDir(['a'.repeat(40)], 'elsewhere/')).rejects.toThrow(
      'Not a directory of this notebook',
    );
  });
});
