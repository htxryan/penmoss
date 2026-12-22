import { createRequire } from 'node:module';
import { expect, seeded, test, type Page } from './fixtures';
import { visit } from './support/app';

// PEN-204: every screen at a phone's size (375 × 812) and a laptop's (1280 × 800), light and dark,
// through the UI audit (scripts/ui-audit.cjs): no Title Case misses,
// nothing sticking out of its box, no sideways scrolling, and equal answers equal. The screens
// are the app's own, as a browser at a relay's /app shows them too.

const { audit } = createRequire(import.meta.url)('../../../../scripts/ui-audit.cjs') as {
  audit: (
    page: Page,
  ) => Promise<{ findings: Array<{ kind: string; where: string; detail: string }> }>;
};

const SIZES = {
  phone: { width: 375, height: 812 },
  laptop: { width: 1280, height: 800 },
} as const;

test.use({
  // Settings has Privacy, and its usage data page, only on a Mac with analytics.
  analytics: { consent: 'yes' },
  seed: {
    name: 'Notes',
    folders: ['Projects'],
    notes: [
      {
        title: 'Audit Note',
        markdown:
          '# A Heading\n\nA paragraph with **bold** and a [[Second Note]] link.\n\n- [ ] Review release\n- One\n- Two\n',
        folder: 'Projects',
      },
      // Enough tags that the Tags page's list has to scroll at both sizes.
      {
        title: 'Second Note',
        markdown: `The second note. ${Array.from({ length: 40 }, (_, i) => `#topic${i}`).join(' ')}`,
      },
    ],
  },
});

for (const [size, viewport] of Object.entries(SIZES)) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${size}, ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });

      test('every screen passes the UI audit', async ({ page, notebook }) => {
        test.setTimeout(240_000);
        const { noteIds, info } = seeded(notebook);
        const screens = [
          '/',
          `/notes/${noteIds[0]}`,
          '/tags',
          '/tasks',
          '/trash',
          '/graph',
          `/settings/git-notebooks/${info.notebookId}`,
          '/settings/privacy/data',
        ];
        // Every Settings section this host shows, as its nav lists them.
        await visit(page, '/settings');
        await expect(page.locator('#root')).not.toBeEmpty();
        const sections = await page
          .getByRole('navigation', { name: 'Settings Sections' })
          .getByRole('link')
          .evaluateAll((links) =>
            links
              .map((link) => link.getAttribute('href') ?? '')
              .filter((href) => /^\/settings\/[a-z-]+$/.test(href)),
          );
        expect(sections.length).toBeGreaterThanOrEqual(10);
        const found: string[] = [];
        const shown = new Map<string, string>();
        for (const path of [...screens, ...sections]) {
          await visit(page, path);
          // A seeded note arrives with the first sync, which a slow runner may not have finished.
          if (path.startsWith('/notes/')) {
            await expect(page.getByTestId('note-view')).toHaveAttribute('data-ready', 'true', {
              timeout: 40_000,
            });
          }
          // Its own screen, not the one before it.
          const text = await page.getByRole('main').innerText();
          expect(shown.get(text), `${path} shows its own screen`).toBeUndefined();
          shown.set(text, path);
          const { findings } = await audit(page);
          found.push(
            ...findings.map((each) => `${path} · ${each.kind}: ${each.where} ${each.detail}`),
          );
        }
        expect(found).toEqual([]);
      });
    });
  }
}
