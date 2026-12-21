import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, seeded, test, type Page } from './fixtures';

const DAD_JOKE_COUNT = (
  JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../../../packages/core/data/dad-jokes.json', import.meta.url)),
      'utf8',
    ),
  ) as string[]
).length;

/**
 * Visual regression & layout-invariant guard across 10 representative screens at phone (375×812)
 * and laptop (1280×800) sizes in light and dark modes (PEN-416 / T14).
 *
 * - Always verifies every screen renders a valid PNG screenshot and passes `scripts/ui-audit.cjs`
 *   with zero findings.
 * - When `PENMOSS_VISUAL_BASELINE=<dir>` is set:
 *   - with `PENMOSS_VISUAL_RECORD=1`, records each screen's PNG baseline;
 *   - otherwise, asserts every rendered PNG matches the recorded baseline byte-for-byte.
 */

const { audit } = createRequire(import.meta.url)('../../../../scripts/ui-audit.cjs') as {
  audit: (
    page: Page,
  ) => Promise<{ findings: Array<{ kind: string; where: string; detail: string }> }>;
};

const BASELINE_DIR = process.env['PENMOSS_VISUAL_BASELINE'] ?? '';
const RECORD_BASELINE = process.env['PENMOSS_VISUAL_RECORD'] === '1';

const SIZES = {
  phone: { width: 375, height: 812 },
  laptop: { width: 1280, height: 800 },
} as const;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test.use({
  seed: {
    name: 'Notes',
    folders: ['Projects'],
    notes: [
      {
        title: 'Visual Note',
        markdown: [
          '# Heading One',
          '',
          'A paragraph with **bold**, *italic*, `inline code`, and [[Second Note]].',
          '',
          '> A quoted passage to verify blockquote borders and spacing.',
          '',
          '- [ ] Open task item',
          '- [x] Completed task item',
          '- Bullet item',
          '',
          '```ts',
          'export const answer = 42;',
          '```',
          '',
          '| Column | Value |',
          '| --- | --- |',
          '| One | Alpha |',
          '| Two | Beta |',
          '',
          '#design #visual',
          '',
        ].join('\n'),
        folder: 'Projects',
      },
      {
        title: 'Second Note',
        markdown: 'Linked target note. #design #reference\n',
      },
    ],
  },
});

async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator('#root')).not.toBeEmpty();
  await page.waitForLoadState('networkidle');
  if (path.startsWith('/notes/')) {
    await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
      timeout: 40_000,
    });
    // Wait for async CodeMirror highlighting & token-count plugin badge before snapshotting.
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => document.fonts.ready);
}

for (const [size, viewport] of Object.entries(SIZES)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test('10 core screens keep visual fidelity and pass layout invariants', async ({
        page,
        notebook,
      }) => {
        test.setTimeout(180_000);
        // Pin the empty-screen dad joke so its line count never shifts layout across runs.
        await page.addInitScript((size) => {
          try {
            localStorage.setItem(
              'penmoss.jokeDeck',
              JSON.stringify({ size, left: [0], last: null }),
            );
          } catch {
            // Ignore restricted origins before navigation.
          }
        }, DAD_JOKE_COUNT);
        const { noteIds, info } = seeded(notebook);
        // Visit the note screen first so initial sync finishes before snapshotting Home's sidebar.
        const screens: ReadonlyArray<readonly [string, string]> = [
          ['note', `/notes/${noteIds[0]}`],
          ['home', '/'],
          ['tags', '/tags'],
          ['tasks', '/tasks'],
          ['trash', '/trash'],
          ['graph', '/graph'],
          ['settings-appearance', '/settings/appearance'],
          ['settings-sidebar', '/settings/sidebar'],
          ['settings-notebook', `/settings/git-notebooks/${info.notebookId}`],
          ['settings-privacy', '/settings/privacy/data'],
        ];

        if (BASELINE_DIR) mkdirSync(BASELINE_DIR, { recursive: true });

        const auditProblems: string[] = [];
        const visualDiffs: string[] = [];

        for (const [slug, path] of screens) {
          await visit(page, path);
          const { findings } = await audit(page);
          for (const f of findings) {
            auditProblems.push(`${slug} (${path}) · ${f.kind}: ${f.where} ${f.detail}`);
          }
          const shot = await page.screenshot({
            animations: 'disabled',
            caret: 'hide',
            mask: [
              page.locator(
                [
                  'time',
                  'canvas',
                  '.sync-dot',
                  '.nset-dot',
                  '.save-status .dot',
                  '.nb-badge',
                  '[data-testid="badge-row"]',
                  '[data-testid="badge-colour-row"]',
                  '[data-setting="repository"]',
                  '.git-notebook-page .settings-head-intro',
                  '.info-list dd',
                  '[data-testid="sync-status"]',
                  '[data-testid="git-sync-status"]',
                  '[data-testid="analytics-id"]',
                ].join(', '),
              ),
            ],
          });
          expect(shot.subarray(0, 8).equals(PNG_MAGIC), `${slug} PNG header`).toBe(true);
          expect(shot.byteLength, `${slug} non-empty PNG`).toBeGreaterThan(1_000);

          if (BASELINE_DIR) {
            const file = join(BASELINE_DIR, `${size}-${colorScheme}-${slug}.png`);
            if (RECORD_BASELINE) {
              writeFileSync(file, shot);
            } else {
              expect(existsSync(file), `missing baseline ${file}`).toBe(true);
              const expected = readFileSync(file);
              if (!shot.equals(expected)) {
                const actualFile = join(BASELINE_DIR, `actual-${size}-${colorScheme}-${slug}.png`);
                writeFileSync(actualFile, shot);
                visualDiffs.push(
                  `${size}-${colorScheme}-${slug}: differed from baseline (wrote ${actualFile})`,
                );
              }
            }
          }
        }

        expect(auditProblems).toEqual([]);
        expect(visualDiffs).toEqual([]);
      });
    });
  }
}
