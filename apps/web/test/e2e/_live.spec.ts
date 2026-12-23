// Temporary, never committed: a page held open, driven over HTTP with snippets of Playwright code.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { seeded, test, expect } from './fixtures';
import { visit, body, newNote, setPlugin } from './support/app';
import { SEED } from './_live_seed';
import { schema } from '@penmoss/core/schema';
import { parseMarkdown } from '../../../../packages/core/src/markdown/parse';
import { serializeMarkdown } from '../../../../packages/core/src/markdown/serialize';

const toDoc = (md: string) => parseMarkdown(md).doc.toJSON();
const toMarkdown = (json: unknown) =>
  serializeMarkdown({ frontmatter: null, doc: schema.nodeFromJSON(json) });

const { audit } = createRequire(import.meta.url)('../../../../scripts/ui-audit.cjs');
const OUT = process.env['LIVE_OUT']!;
const PORT = Number(process.env['LIVE_PORT'] ?? 4555);

test.use({
  colorScheme: (process.env['LIVE_SCHEME'] ?? 'light') as 'light' | 'dark',
  ai: true,
  meaning: process.env['LIVE_MEANING'] === '1',
  seed: process.env['LIVE_SEED'] === 'none' ? { notes: [] } : SEED,
  macWindow: process.env['LIVE_MAC'] === '1',
  analytics: { consent: 'yes' },
  viewport: {
    width: Number(process.env['LIVE_W'] ?? 1280),
    height: Number(process.env['LIVE_H'] ?? 800),
  },
  permissions: ['clipboard-read', 'clipboard-write'],
});

test('live', async ({ page, context, host, notebook, browser }) => {
  test.setTimeout(0);
  const errors: string[] = [];
  const watch = (p: typeof page) => {
    p.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`);
    });
    p.on('pageerror', (e) => errors.push(`throw: ${e.message}`));
  };
  watch(page);
  context.on('page', watch);
  const shot = async (name: string, p = page, options = {}) => {
    await p.screenshot({ path: `${OUT}/${name}.png`, ...options });
    return `${OUT}/${name}.png`;
  };
  const state: Record<string, unknown> = {};
  const nb = notebook ? seeded(notebook) : null;
  const ids = Object.fromEntries((SEED.notes ?? []).map((n, i) => [n.title, nb?.noteIds[i]]));
  await page.goto('/');
  if (process.env['LIVE_RUN']) {
    await page.waitForLoadState('networkidle');
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    for (const file of process.env['LIVE_RUN'].split(' ')) {
      const print = (...a: unknown[]) =>
        console.log(`[${file}]`, ...a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))));
      const names = {
        page,
        context,
        host,
        nb,
        ids,
        browser,
        expect,
        visit,
        body,
        newNote,
        setPlugin,
        audit,
        shot,
        print,
        state,
        toDoc,
        toMarkdown,
        errors,
        env: process.env,
        SEED,
      };
      try {
        const code = readFileSync(new URL(`./_live/${file}.js`, import.meta.url), 'utf8');
        await new AsyncFunction(...Object.keys(names), code)(...Object.values(names));
      } catch (error) {
        print('ERROR', String((error as Error).message).slice(0, 1500));
      }
      for (const e of errors.splice(0)) print('CONSOLE', e.slice(0, 400));
    }
    return;
  }
  await new Promise<void>((done) => {
    const server = createServer((req, res) => {
      let code = '';
      req.on('data', (d) => (code += d));
      req.on('end', () => {
        void (async () => {
          const log: string[] = [];
          const print = (...a: unknown[]) =>
            log.push(
              a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x, null, 1))).join(' '),
            );
          try {
            if (code.trim() === 'QUIT') {
              res.end('bye');
              server.close();
              return done();
            }
            const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
            const names = {
              page,
              context,
              host,
              nb,
              ids,
              browser,
              expect,
              visit,
              body,
              newNote,
              setPlugin,
              audit,
              shot,
              print,
              state,
            };
            const value = await new AsyncFunction(...Object.keys(names), code)(
              ...Object.values(names),
            );
            if (value !== undefined) print(value);
          } catch (error) {
            print('ERROR', String((error as Error).message).slice(0, 1500));
          }
          for (const e of errors.splice(0)) print('CONSOLE', e.slice(0, 400));
          res.end(log.join('\n') + '\n');
        })();
      });
    });
    server.listen(PORT, '127.0.0.1');
  });
});
