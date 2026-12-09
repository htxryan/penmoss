import { ChangeSet, Text } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { LiveFile, textOf } from '../src/live';
import { PAGE_TEMPLATES, templateFiles } from '../src/templates';

/**
 * The host's side, as `item.files.*` keeps it (packages/plugins live-files.ts): one text and its
 * number; a change against an older number is refused as stale. Each client hears the host in
 * order (events and answers on one port), a little later.
 */
class Host {
  text = '';
  version = 0;
  private readonly clients: Client[] = [];

  connect(): Client {
    const client = new Client(this);
    this.clients.push(client);
    return client;
  }

  change(from: Client, version: number, changes: [number, number, string][]) {
    if (version !== this.version) return { stale: true, version: this.version };
    for (const [start, end, insert] of changes.slice().reverse()) {
      this.text = this.text.slice(0, start) + insert + this.text.slice(end);
      this.version += 1;
      const numbered = this.version;
      // Each replacement heard by the others as its own numbered change, as the host's Yjs does.
      for (const other of this.clients) {
        if (other !== from)
          other.deliver(() =>
            other.file.remote({
              path: 'a.js',
              version: numbered,
              change: [start, end, insert],
            }),
          );
      }
    }
    return { version: this.version };
  }
}

class Client {
  doc: Text = Text.empty;
  file!: LiveFile;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly host: Host) {}

  deliver(run: () => void) {
    this.queue.push(run);
  }

  /** Runs what the host has said to this client, in order, each as its own task as a port does. */
  async drain(count = Infinity) {
    while (count-- > 0 && this.queue.length > 0) {
      this.queue.shift()!();
      await settle();
    }
  }

  async open() {
    this.file = new LiveFile(
      {
        call: (method, params) =>
          new Promise((resolve) => {
            const p = params as { version: number; changes: [number, number, string][] };
            if (method === 'item.files.open') {
              resolve({ text: this.host.text, version: this.host.version });
            } else if (method === 'item.files.change') {
              const answer = this.host.change(this, p.version, p.changes);
              this.deliver(() => resolve(answer));
            } else resolve(undefined);
          }),
      },
      'a.js',
      (changes) => {
        this.doc = changes.apply(this.doc);
      },
      (why) => {
        throw new Error(`lost: ${why} at host ${this.host.version}`);
      },
    );
    this.doc = textOf(await this.file.open());
  }

  type(random: () => number) {
    const at = Math.floor(random() * (this.doc.length + 1));
    const end = Math.min(this.doc.length, at + Math.floor(random() * 3));
    const insert = random() < 0.7 ? String.fromCharCode(97 + Math.floor(random() * 26)) : '';
    if (at === end && !insert) return;
    const changes = ChangeSet.of({ from: at, to: end, insert }, this.doc.length);
    this.doc = changes.apply(this.doc);
    this.file.local(changes);
  }
}

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a file edited live by two people (PEN-297 T6)', () => {
  it('ends the same everywhere, whatever order the edits cross in', async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const random = seeded(seed);
      const host = new Host();
      host.text = 'const a = 1;\n';
      const one = host.connect();
      const two = host.connect();
      await one.open();
      await two.open();
      for (let step = 0; step < 60; step++) {
        const who = random() < 0.5 ? one : two;
        if (random() < 0.6) who.type(random);
        else await who.drain(1 + Math.floor(random() * 3));
        await settle();
      }
      for (let round = 0; round < 50 && !(one.file.settled && two.file.settled); round++) {
        await one.drain();
        await two.drain();
      }
      await one.drain();
      await two.drain();
      expect(one.file.settled && two.file.settled).toBe(true);
      expect(one.doc.toString(), `seed ${seed}`).toBe(host.text);
      expect(two.doc.toString(), `seed ${seed}`).toBe(host.text);
    }
  });

  it('says a deleted file is gone', async () => {
    const host = new Host();
    const lost: string[] = [];
    const file = new LiveFile(
      { call: () => Promise.resolve({ text: '', version: 0 }) },
      'a.js',
      () => undefined,
      (why) => lost.push(why),
    );
    await file.open();
    file.remote({ path: 'a.js', deleted: true });
    file.remote({ path: 'a.js', version: 5, change: [0, 0, 'x'] });
    expect(lost).toEqual(['deleted']);
    expect(host.text).toBe('');
  });

  it('opens again when it misses a change', async () => {
    const lost: string[] = [];
    const file = new LiveFile(
      { call: () => Promise.resolve({ text: 'abc', version: 3 }) },
      'a.js',
      () => undefined,
      (why) => lost.push(why),
    );
    await file.open();
    file.remote({ path: 'a.js', version: 5, change: [0, 0, 'x'] });
    expect(lost).toEqual(['resync']);
  });
});

describe('what a new page begins with', () => {
  it('is one blank page: an index.html with its own style and script', () => {
    expect(PAGE_TEMPLATES.map((each) => each.id)).toEqual(['blank']);
    const files = templateFiles(PAGE_TEMPLATES[0]!);
    expect(Object.keys(files).sort()).toEqual(['app.js', 'index.html', 'style.css']);
    expect(files['index.html']).toContain('href="style.css"');
    expect(files['index.html']).toContain('src="app.js"');
  });
});
