/**
 * penmoss.app as it is served (T80.15, P9, P13, P14): the built site under `wrangler dev` with the
 * real `_headers`. The brochure pages run no script under the site-wide policy; the docs run only
 * their own, with search, the theme switch and the mobile menu working under the docs' policy,
 * and nothing loads from anywhere but this site. Both policies allow Cloudflare Web Analytics'
 * beacon (PEN-123), which Cloudflare adds only as it serves penmoss.app, so here the policy text
 * is checked, and that no page logs a policy error or any other.
 */
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test';

const SITE_POLICY =
  "default-src 'none'; script-src https://static.cloudflareinsights.com; style-src 'unsafe-inline'; img-src 'self'; connect-src https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/** The only hosts either policy names: the analytics beacon's script, and where it reports. */
const ANALYTICS_HOSTS = {
  'script-src': ['https://static.cloudflareinsights.com'],
  'connect-src': ['https://cloudflareinsights.com'],
};

/** The hosts each directive of a policy allows, by directive. */
function hostsOf(policy: string) {
  const hosts: Record<string, string[]> = {};
  for (const directive of policy.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    const found = sources.filter((source) => /^https?:/i.test(source));
    if (name && found.length) hosts[name] = found;
  }
  return hosts;
}

/** Every request leaving the site, and every console error, while `run` runs. */
async function watch(page: Page, run: () => Promise<void>) {
  const origin = new URL(test.info().project.use.baseURL ?? 'http://localhost').origin;
  const offsite: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['http:', 'https:'].includes(url.protocol)) return;
    if (url.origin !== origin && !url.hostname.match(/^(localhost|127\.0\.0\.1)$/))
      offsite.push(url.href);
  });
  page.on('console', (message: ConsoleMessage) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await run();
  return { offsite, errors };
}

const BROCHURE = ['/', '/features', '/pricing', '/privacy'];

/** What a download button looks like: the styles PEN-73 keeps equal in both sections. */
function looks(link: ReturnType<Page['locator']>) {
  return link.evaluate((el) => {
    const s = getComputedStyle(el);
    const label = getComputedStyle(el.querySelector('.label')!);
    const sub = getComputedStyle(el.querySelector('.sub')!);
    return {
      background: s.backgroundColor,
      border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
      padding: s.padding,
      radius: s.borderRadius,
      label: label.fontSize,
      sub: sub.fontSize,
      height: el.getBoundingClientRect().height,
    };
  });
}

test.describe('the brochure pages', () => {
  for (const route of BROCHURE) {
    test(`${route} runs no script and keeps the site-wide policy`, async ({ page }) => {
      const { offsite, errors } = await watch(page, async () => {
        const response = await page.goto(route);
        expect(response?.status()).toBe(200);
        expect(response?.headers()['content-security-policy']).toBe(SITE_POLICY);
        expect(response?.headers()['x-content-type-options']).toBe('nosniff');
      });
      expect(await page.locator('script').count()).toBe(0);
      expect(offsite).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test('the download buttons go straight to the latest stable release on GitHub (P1, P2)', async ({
    page,
  }) => {
    await page.goto('/');
    const mac = 'https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.dmg';
    const apk = 'https://github.com/htxryan/penmoss/releases/latest/download/Penmoss.apk';
    const hero = page.locator('.hero');
    await expect(hero.getByRole('link', { name: 'Download for Mac' })).toHaveAttribute('href', mac);
    await expect(hero.getByRole('link', { name: 'Download for Android' })).toHaveAttribute(
      'href',
      apk,
    );
    const downloads = page.locator('#download');
    await expect(downloads.getByRole('link', { name: 'Download for Mac' })).toHaveAttribute(
      'href',
      mac,
    );
    await expect(downloads.getByRole('link', { name: 'Download for Android' })).toHaveAttribute(
      'href',
      apk,
    );
    await expect(downloads.getByRole('link', { name: 'Install Guide for Mac' })).toHaveAttribute(
      'href',
      '/docs/install/mac/',
    );
    await expect(
      downloads.getByRole('link', { name: 'Install Guide for Android' }),
    ).toHaveAttribute('href', '/docs/install/android/');
    await expect(downloads.getByRole('link', { name: 'Alpha Builds' })).toHaveAttribute(
      'href',
      'https://github.com/htxryan/penmoss/releases/tag/alpha',
    );
    await expect(downloads.getByRole('link', { name: 'All Releases' })).toHaveAttribute(
      'href',
      'https://github.com/htxryan/penmoss/releases',
    );
  });

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 375, height: 812 },
  ]) {
    test(`the hero says both lead ideas and shows both downloads without scrolling at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Your Git. Your Agents. Your Notes.',
      );
      for (const name of ['Download for Mac', 'Download for Android']) {
        const box = await page.locator('.hero').getByRole('link', { name }).boundingBox();
        expect(box, name).not.toBeNull();
        expect(box!.y + box!.height, name).toBeLessThanOrEqual(viewport.height);
      }
    });
  }

  test('the hero and Download draw the same download buttons (PEN-73)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.locator('a.download-button')).toHaveCount(4);
    const css = await page.evaluate(() =>
      [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules].map((r) => r.cssText))
        .join('\n'),
    );
    expect(css).not.toMatch(/\.hero-cta|\.download-option|\.facts\b/);
    for (const name of ['Download for Mac', 'Download for Android']) {
      const hero = page.locator('.hero').getByRole('link', { name });
      const bottom = page.locator('#download').getByRole('link', { name });
      await expect(hero).toHaveClass(/download-button/);
      await expect(bottom).toHaveClass(/download-button/);
      expect(await bottom.innerText(), name).toBe(await hero.innerText());
      expect(await looks(bottom), name).toEqual(await looks(hero));
    }
    await expect(page.locator('#download .install-line')).toHaveText(
      'Install Guide for Mac · Install Guide for Android',
    );
    await expect(page.locator('#download .download-group + .release-line')).toHaveCount(1);
    await page.screenshot({ path: test.info().outputPath('hero-1440.png') });
    const bottom = page.locator('#download');
    await bottom.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2000);
    await bottom.screenshot({ path: test.info().outputPath('download-1440.png') });
    await expect(bottom.getByRole('link', { name: 'Download for Android' })).toBeInViewport();
  });

  test('Download stacks like the hero on a phone (PEN-73)', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    const section = page.locator('#download');
    await section.scrollIntoViewIfNeeded();
    for (const scope of [page.locator('.hero'), section]) {
      const mac = (await scope.getByRole('link', { name: 'Download for Mac' }).boundingBox())!;
      const apk = (await scope.getByRole('link', { name: 'Download for Android' }).boundingBox())!;
      expect(apk.y).toBeGreaterThanOrEqual(mac.y + mac.height);
      for (const box of [mac, apk])
        expect(Math.abs(box.x + box.width / 2 - 375 / 2)).toBeLessThanOrEqual(1);
    }
    await page.waitForTimeout(2000);
    await section.screenshot({ path: test.info().outputPath('download-375.png') });
    await expect(section.getByRole('link', { name: 'Download for Android' })).toBeInViewport();
  });

  test('download buttons hover and focus alike in both sections (PEN-73)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const state = (link: ReturnType<Page['locator']>) =>
      link.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          background: s.backgroundColor,
          border: s.borderColor,
          outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`,
        };
      });
    const accent = await page.evaluate(() => {
      const probe = document.createElement('div');
      document.body.append(probe);
      probe.style.color = 'var(--pm-accent)';
      probe.style.backgroundColor = 'var(--pm-accent-hover)';
      const s = getComputedStyle(probe);
      const out = { accent: s.color, hover: s.backgroundColor };
      probe.remove();
      return out;
    });
    for (const name of ['Download for Mac', 'Download for Android']) {
      const states: Record<string, unknown>[] = [];
      for (const scope of ['.hero', '#download']) {
        const link = page.locator(scope).getByRole('link', { name });
        await link.hover();
        const hovered = await state(link);
        if (name === 'Download for Mac') expect(hovered.background).toBe(accent.hover);
        else expect(hovered.border).toBe(accent.accent);
        await page.mouse.move(0, 0);
        await page.keyboard.press('Shift');
        await link.focus();
        const focused = await state(link);
        expect(focused.outline, name).toBe(`solid 2px ${accent.accent}`);
        states.push({ hovered, focused });
      }
      expect(states[1], name).toEqual(states[0]);
    }
    await page.locator('#download').getByRole('link', { name: 'Download for Mac' }).hover();
    await page.waitForTimeout(2000);
  });

  for (const width of [320, 375, 768, 1440]) {
    test(`no page scrolls sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const route of [...BROCHURE, '/no-such-page']) {
        await page.goto(route);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, route).toBe(0);
      }
    });
  }

  test('each page has its landmarks, one h1, alt text and its metadata', async ({ page }) => {
    for (const route of BROCHURE) {
      await page.goto(route);
      await expect(page.getByRole('banner'), route).toHaveCount(1);
      await expect(page.getByRole('main'), route).toHaveCount(1);
      await expect(page.getByRole('contentinfo'), route).toHaveCount(1);
      await expect(page.getByRole('navigation', { name: 'Site' }), route).toHaveCount(1);
      await expect(page.locator('h1'), route).toHaveCount(1);
      for (const img of await page.locator('img').all()) {
        expect(await img.getAttribute('alt'), route).not.toBeNull();
      }
      await expect(page.getByRole('link', { name: 'Features' }).first()).toHaveAttribute(
        'href',
        '/features',
      );
      const canonical = `https://penmoss.app${route === '/' ? '/' : route}`;
      await expect(page.locator('link[rel="canonical"]'), route).toHaveAttribute(
        'href',
        new RegExp(`^${canonical}/?$`),
      );
      await expect(page.locator('meta[property="og:image"]'), route).toHaveAttribute(
        'content',
        'https://penmoss.app/img/social.png',
      );
      await expect(page.locator('meta[name="twitter:card"]'), route).toHaveAttribute(
        'content',
        'summary_large_image',
      );
      await expect(page.locator('meta[name="description"]'), route).toHaveAttribute(
        'content',
        /.{40,}/,
      );
    }
  });

  test('the social image, favicon, robots.txt and sitemap answer', async ({ request }) => {
    const social = await request.get('/img/social.png');
    expect(social.status()).toBe(200);
    expect(social.headers()['content-type']).toBe('image/png');
    expect((await request.get('/favicon.svg')).status()).toBe(200);
    const robots = await request.get('/robots.txt');
    expect(await robots.text()).toContain('Sitemap: https://penmoss.app/sitemap-index.xml');
    const sitemap = await (await request.get('/sitemap-0.xml')).text();
    for (const path of ['/', '/features/', '/privacy/', '/docs/']) {
      expect(sitemap).toContain(`<loc>https://penmoss.app${path}</loc>`);
    }
  });

  test('every link on the brochure pages to this site answers', async ({ page, request }) => {
    const checked = new Set<string>();
    for (const route of BROCHURE) {
      await page.goto(route);
      const hrefs = await page
        .locator('a[href^="/"]')
        .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
      for (const href of hrefs) {
        const path = href.split('#')[0] ?? '';
        if (checked.has(path)) continue;
        checked.add(path);
        const response = await request.get(path);
        expect(response.status(), `${route} links to ${href}`).toBe(200);
      }
    }
    expect(checked.size).toBeGreaterThan(10);
  });

  test('the footer links Ryan Henderson to ryanhenderson.dev on every brochure page', async ({
    page,
  }) => {
    for (const route of BROCHURE) {
      await page.goto(route);
      const name = page.locator('.site-footer').getByRole('link', { name: 'Ryan Henderson' });
      await expect(name, route).toHaveAttribute('href', 'https://ryanhenderson.dev');
      await expect(page.locator('.footer-brand'), route).toHaveText(/^© \d{4} Ryan Henderson$/);
    }
  });

  test('the brochure pages stay light on a dark system, as drawn (A1220)', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    for (const route of [...BROCHURE, '/no-such-page']) {
      await page.goto(route);
      const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      expect(background, route).toBe('rgb(251, 250, 246)');
    }
  });

  test('the hero shows the release line and the agents, and the home page shows the Features page’s eight capabilities', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('Penmoss: Your Git. Your Agents. Your Notes.');
    // No pill over the title, and the title close under the header (PEN-74).
    await expect(page.locator('.hero .pill')).toHaveCount(0);
    const header = await page.locator('.site-header').boundingBox();
    const title = await page.locator('#hero-title').boundingBox();
    expect(title!.y - (header!.y + header!.height)).toBeLessThanOrEqual(48);
    await expect(page.locator('.arch img')).toHaveCount(4);
    // The apps and the agents side by side, both wired down into the repo, at any width.
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const [apps, agents] = await page.locator('.arch-group').all();
      expect(apps).toBeDefined();
      expect(agents).toBeDefined();
      const repo = (await page.locator('.arch-repo').boundingBox())!;
      const a = (await apps!.boundingBox())!;
      const b = (await agents!.boundingBox())!;
      expect(Math.abs(a.y - b.y), `${width}`).toBeLessThan(2);
      expect(repo.y, `${width}`).toBeGreaterThan(a.y + a.height);
    }
    await expect(page.locator('#features .feature-card h3')).toHaveText([
      'Write',
      'Capture',
      'Organize',
      'Find',
      'Work with Agents',
      'Own Your Notes',
      'Use Everywhere',
      'Customize',
    ]);
    await expect(page.locator('#features .feature-card a').first()).toHaveAttribute(
      'href',
      '/features#write',
    );
    await expect(page.locator('#download')).toContainText('Install Guide');
    await expect(page.getByRole('link', { name: 'All Features' })).toHaveAttribute(
      'href',
      '/features',
    );
  });

  test('Pricing shows Free at $0 and Supporter at $2 a month or any amount on GitHub Sponsors, linked from every page (A1798)', async ({
    page,
  }) => {
    await page.goto('/pricing');
    await expect(page).toHaveTitle('Pricing · Penmoss');
    await expect(page.locator('.tier')).toHaveCount(2);
    await expect(page.locator('#free .tier-price')).toHaveText('$0 forever');
    await expect(page.locator('#supporter .tier-price')).toHaveText('$2 per month');
    await expect(page.locator('#free')).toContainText('Seriously, it’s fine');
    await expect(page.locator('#supporter')).toContainText('devilishly attractive');
    await expect(page.locator('#free .tier-button')).toHaveAttribute('href', '/#download');
    await expect(page.locator('#supporter .tier-blurb')).toContainText(
      'Or any amount you like, monthly or once. Paid through GitHub Sponsors.',
    );
    await expect(page.locator('#supporter .tier-button')).toHaveAttribute(
      'href',
      'https://github.com/sponsors/htxryan',
    );
    await expect(page.locator('#supporter .tier-button')).toHaveText('Sponsor on GitHub');
    await expect(page.locator('.compare tbody tr')).toHaveCount(8);
    for (const route of ['/', '/features', '/privacy']) {
      await page.goto(route);
      await expect(page.locator('.site-nav a', { hasText: 'Pricing' })).toHaveAttribute(
        'href',
        '/pricing',
      );
      await expect(page.locator('.footer-nav a', { hasText: 'Pricing' })).toHaveAttribute(
        'href',
        '/pricing',
      );
      await expect(page.locator('.footer-nav a', { hasText: 'Home' })).toHaveAttribute('href', '/');
    }
  });

  test('the header keeps one row at every width, GitHub and Download as icons when narrow (A1798)', async ({
    page,
  }) => {
    for (const width of [320, 390, 700, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of BROCHURE) {
        await page.goto(route);
        const brand = (await page.locator('.site-header .brand').boundingBox())!;
        const download = page.getByRole('link', { name: 'Download', exact: true }).first();
        const box = (await download.boundingBox())!;
        expect(
          Math.abs(box.y + box.height / 2 - (brand.y + brand.height / 2)),
          `${route} at ${width}`,
        ).toBeLessThan(4);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `${route} at ${width}`,
        ).toBe(width);
        await expect(page.locator('.site-nav .github .nav-label')).toBeVisible({
          visible: width > 760,
        });
      }
    }
  });

  test('a missing page answers 404 with the site 404 page', async ({ page }) => {
    const response = await page.goto('/no-such-page');
    expect(response?.status()).toBe(404);
    await expect(page).toHaveTitle('Not found · Penmoss');
    expect(await page.locator('script').count()).toBe(0);
  });
});

test.describe('the docs', () => {
  test('the docs home has its own policy and breaks none of it', async ({ page }) => {
    const { offsite, errors } = await watch(page, async () => {
      const response = await page.goto('/docs/');
      expect(response?.status()).toBe(200);
      const policy = response?.headers()['content-security-policy'] ?? '';
      expect(policy).toMatch(
        /^default-src 'none'; script-src 'self' 'wasm-unsafe-eval' https:\/\/static\.cloudflareinsights\.com 'sha256-/,
      );
      expect(hostsOf(policy)).toEqual(ANALYTICS_HOSTS);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Penmoss Docs');
    });
    expect(offsite).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the header has the mark, the docs home, Home and GitHub; every page links to its source', async ({
    page,
  }) => {
    for (const route of ['/docs/', '/docs/install/mac/']) {
      await page.goto(route);
      const title = page.locator('header a.site-title');
      await expect(title).toHaveAttribute('href', '/docs/');
      await expect(title).toHaveText(/Penmoss\s*Docs/);
      await expect(title.locator('svg')).toHaveCount(1);
      await expect(
        page.locator('header').getByRole('link', { name: 'Home', exact: true }),
      ).toHaveAttribute('href', '/');
      await expect(page.locator('header').getByRole('link', { name: 'Features' })).toHaveCount(0);
      await expect(
        page.locator('header a[href="https://github.com/htxryan/penmoss"]').first(),
      ).toBeAttached();
      await expect(page.getByRole('link', { name: 'Edit This Page on GitHub' })).toHaveAttribute(
        'href',
        /^https:\/\/github\.com\/htxryan\/penmoss\/edit\/main\/site\/src\/content\/docs\/docs\/.+\.mdx?$/,
      );
    }
  });

  test('search finds a page and opens it, under the policy', async ({ page }) => {
    const { offsite, errors } = await watch(page, async () => {
      await page.goto('/docs/');
      await page.getByRole('button', { name: 'Search' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Search' }).fill('Safe Storage');
      const result = dialog.getByRole('link', { name: /The Mac App/ }).first();
      await expect(result).toBeVisible();
      await result.click();
      await expect(page).toHaveURL(/\/docs\/install\/mac\//);
    });
    expect(offsite).toEqual([]);
    expect(errors).toEqual([]);
  });

  // T80.16: every section of the sidebar is in the search index, by a word only its page has.
  for (const { section, query, title, path } of [
    {
      section: 'Get started',
      query: 'Play Protect',
      title: /The Android App/,
      path: '/docs/install/android/',
    },
    {
      section: 'Write and organise',
      query: 'AVIF',
      title: /The Editor/,
      path: '/docs/editor/',
    },
    {
      section: 'Agents',
      query: 'opencode.json',
      title: /Connect an Agent/,
      path: '/docs/agents/connect/',
    },
    {
      section: 'Reference',
      query: 'idempotencyKey',
      title: /MCP/,
      path: '/docs/reference/mcp/',
    },
    {
      section: 'Help',
      query: 'analytics',
      title: /Privacy and Security/,
      path: '/docs/help/privacy/',
    },
  ]) {
    test(`search finds a page in ${section}`, async ({ page }) => {
      await page.goto('/docs/');
      await page.getByRole('button', { name: 'Search' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('textbox', { name: 'Search' }).fill(query);
      const result = dialog.getByRole('link', { name: title }).first();
      await expect(result).toBeVisible();
      await result.click();
      await expect(page).toHaveURL(new RegExp(`${path.replaceAll('/', '\\/')}`));
    });
  }

  test('the docs start light, even on a dark system, and the theme switch changes the theme', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('/docs/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const select = page.locator('starlight-theme-select select').first();
    await select.selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await select.selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('the menu opens on a phone, with no sideways scroll', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { errors } = await watch(page, async () => {
      await page.goto('/docs/');
      await page.getByRole('button', { name: 'Menu' }).click();
      await expect(
        page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'The Mac App' }),
      ).toBeVisible();
    });
    expect(errors).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });

  // PEN-111 (RN13): the stable releases' notes, from the latest release's release-notes.json at
  // build time, and 0.2.0, from before notes began (releases.mjs), whether or not GitHub answered.
  test('Release notes lists the stable releases down to 0.2.0, from the page foot and Updates', async ({
    page,
  }) => {
    await page.goto('/docs/help/updates/');
    await page
      .getByRole('main')
      .getByRole('link', { name: 'Release notes', exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/docs\/releases\/$/);
    await page.goto('/docs/help/updates/');
    await page
      .getByRole('navigation', { name: 'More' })
      .getByRole('link', { name: 'Release Notes' })
      .click();
    await expect(page).toHaveURL(/\/docs\/releases\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Release Notes');
    const releases = page.locator('.pm-release');
    await expect(releases.first().getByRole('heading', { level: 2 })).toHaveText(/^\d+\.\d+\.\d+$/);
    const first = page.locator('.pm-release[data-version="0.2.0"]');
    await expect(first).toHaveCount(1);
    await expect(releases.last()).toHaveAttribute('data-version', '0.2.0');
    await expect(first.getByRole('heading', { level: 3 })).toHaveText(['New']);
    await expect(first).toContainText('November 8, 2026');
    await expect(first).toContainText('The first public release of Penmoss');
    await expect(first.getByRole('link', { name: 'on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/htxryan/penmoss/releases/tag/v0.2.0',
    );
  });

  // A1351: a short sidebar. Only Get Started is open on the docs home; a folded section opens
  // when it holds the page you are on. Release Notes, Privacy and Send Feedback are in the foot.
  // A1722 added the folded Your Relay section, with Penmoss in a Browser moved into it.
  test('the sidebar starts short, and opens the section holding the page', async ({ page }) => {
    await page.goto('/docs/');
    const nav = page.getByRole('navigation', { name: 'Main' });
    const groups = nav.locator('details');
    await expect(groups).toHaveCount(6);
    await expect(nav.locator('summary')).toHaveText([
      'Get Started',
      'Write and Organize',
      'Agents',
      'Your Relay',
      'Reference',
      'Help',
    ]);
    await expect(nav.locator('details[open]')).toHaveCount(1);
    await expect(nav.locator('details[open] summary')).toHaveText('Get Started');
    // 29 pages in all (34 before A1351, 26 before Time Machine, 27 before AI Descriptions, 28
    // before the Time Machine went, PEN-190, 27 before Use Penmoss in Claude, PEN-195, 28 before
    // Penmoss in a Browser, PEN-201; 31 since A1722 joined Comments to Agents into Comments and
    // added Set Up Your Relay, Manage Your Relay and Git Sign-In and Tokens; 32 with Bases,
    // PEN-269; 33 with Pages and Plug-Ins, PEN-296; 34 with Build a Plug-In, T3; 35 with Browser
    // Extension, PEN-256; 36 with Templates, PEN-363), but what shows is six section rows and Get Started's five pages.
    await expect(nav.locator('a[href^="/docs/"]')).toHaveCount(36);
    await expect(nav.getByRole('link')).toHaveText([
      'Introduction',
      'The Mac App',
      'The Android App',
      'Browser Extension',
      'Your First Notebook',
      'More Devices',
    ]);
    for (const name of ['Release Notes', 'Privacy and Security', 'Send Feedback']) {
      await expect(nav.locator('a', { hasText: name })).toHaveCount(0);
    }
    const foot = page.getByRole('navigation', { name: 'More' });
    await expect(foot.getByRole('link')).toHaveText([
      'Release Notes',
      'Privacy and Security',
      'Send Feedback',
    ]);
    await page.goto('/docs/agents/connect/');
    await expect(nav.locator('details[open] summary')).toHaveText(['Get Started', 'Agents']);
    await expect(nav.getByRole('link', { name: 'Connect an Agent' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('Connect an agent shows one agent at a time, and the choice holds for the page', async ({
    page,
  }) => {
    const { errors } = await watch(page, async () => {
      await page.goto('/docs/agents/connect/');
      const tabs = page.getByRole('tablist').first();
      await expect(tabs.getByRole('tab')).toHaveText([
        'Claude Code',
        'Codex',
        'OpenCode',
        'Other MCP clients',
      ]);
      await expect(page.getByText('claude mcp add penmoss -- ')).toBeVisible();
      await expect(page.getByText('[mcp_servers."penmoss"]')).toBeHidden();
      await tabs.getByRole('tab', { name: 'Codex' }).click();
      await expect(page.getByText('[mcp_servers."penmoss"]')).toBeVisible();
      await expect(page.getByText('claude mcp add penmoss -- ')).toBeHidden();
      await page.reload();
      await expect(page.getByText('[mcp_servers."penmoss"]')).toBeVisible();
    });
    expect(errors).toEqual([]);
  });

  // A1351: the pages that moved answer with a permanent redirect to where their text went.
  const redirects: readonly (readonly [string, string])[] = [
    ['/docs/agents/claude-code/', '/docs/agents/connect/'],
    ['/docs/agents/codex/', '/docs/agents/connect/'],
    ['/docs/agents/opencode', '/docs/agents/connect/'],
    ['/docs/agents/other-mcp/', '/docs/agents/connect/'],
    ['/docs/mac/', '/docs/install/mac/'],
    ['/docs/android', '/docs/install/android/'],
  ];
  for (const [from, to] of redirects) {
    test(`${from} moved to ${to}`, async ({ page, request }) => {
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status()).toBe(301);
      expect(new URL(response.headers()['location'] ?? '', 'http://x').pathname).toBe(to);
      await page.goto(`${from}#receive-comments-from-your-notes`);
      expect(new URL(page.url()).pathname).toBe(to);
    });
  }

  test('a moved heading keeps its anchor on its new page', async ({ page }) => {
    await page.goto('/docs/mac/#keep-on-top');
    await expect(page).toHaveURL(/\/docs\/install\/mac\/#keep-on-top$/);
    await expect(page.locator('#keep-on-top')).toBeInViewport();
    await page.goto('/docs/agents/claude-code/#receive-comments-from-your-notes');
    await expect(page.locator('#receive-comments-from-your-notes')).toBeInViewport();
  });

  test('Features and the docs home list the same features by capability, each linked to a heading that exists, beside the Mac and Android', async ({
    page,
    request,
  }) => {
    const links = (selector: string) =>
      page
        .locator(selector)
        .evaluateAll((found) =>
          found.map((a) => ({ title: a.textContent.trim(), href: a.getAttribute('href') ?? '' })),
        );
    await page.goto('/features/');
    await expect(page.locator('section.cap')).toHaveCount(8);
    // Each capability's picture: the Mac's shot and Android's of the same feature, both served.
    const pictures = await page
      .locator('section.cap .pair')
      .evaluateAll((pairs) =>
        pairs.map((pair) =>
          [...pair.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? ''),
        ),
      );
    expect(pictures).toHaveLength(8);
    for (const [mac = '', android = ''] of pictures) {
      expect(mac).toMatch(/^\/img\/[a-z-]+-light\.webp$/);
      expect(android).toMatch(/^\/img\/android-[a-z-]+-light\.webp$/);
      for (const src of [mac, android]) expect((await request.get(src)).status(), src).toBe(200);
    }
    const highlights = await links('.ticks h3 a');
    const brochure = await links('.every-group a');
    await page.goto('/docs/');
    const docs = await links('.pm-every-group a');
    expect(docs.length).toBeGreaterThan(60);
    expect(brochure).toEqual(docs);
    // A feature's parts sit under it: Boards and Formulas under Bases.
    await expect(
      page
        .locator('.pm-every-group li', { has: page.locator('> a', { hasText: 'Bases' }) })
        .locator('li a'),
    ).toHaveText(['Boards', 'Formulas']);

    for (const { title, href } of [...docs, ...highlights]) {
      const [path = '', anchor] = href.split('#');
      const response = await request.get(path);
      expect(response.status(), `${title} links to ${href}`).toBe(200);
      if (anchor)
        expect(await response.text(), `${title} links to ${href}`).toContain(`id="${anchor}"`);
    }
    await page.goto('/features/');
    // Each capability's icon sits on its title's line, before it.
    const icon = (await page.locator('#organize .group-icon').boundingBox())!;
    const title = (await page.locator('#organize-title').boundingBox())!;
    expect(icon.x + icon.width).toBeLessThan(title.x);
    expect(Math.abs(icon.y + icon.height / 2 - (title.y + title.height / 2))).toBeLessThan(6);
  });

  test('docs pages share the social card, and the docs home names the site once', async ({
    page,
  }) => {
    await page.goto('/docs/');
    await expect(page).toHaveTitle('Penmoss Docs');
    for (const route of [
      '/docs/',
      '/docs/install/mac/',
      '/docs/agents/connect/',
      '/docs/releases/',
    ]) {
      await page.goto(route);
      await expect(page.locator('meta[property="og:image"]'), route).toHaveAttribute(
        'content',
        'https://penmoss.app/img/social.png',
      );
      await expect(page.locator('meta[name="twitter:image"]'), route).toHaveAttribute(
        'content',
        'https://penmoss.app/img/social.png',
      );
      await expect(page.locator('meta[name="twitter:card"]'), route).toHaveAttribute(
        'content',
        'summary_large_image',
      );
      await expect(page.locator('title'), route).toHaveCount(1);
      expect(await page.title(), route).not.toMatch(/Penmoss Docs \| Penmoss Docs/);
    }
    await page.goto('/docs/install/mac/');
    await expect(page).toHaveTitle('The Mac App | Penmoss Docs');
  });
});

test.describe('Cloudflare Web Analytics (PEN-123)', () => {
  // Cloudflare adds the beacon only as it serves penmoss.app, so it can't load here: this checks
  // that every policy allows it, and that no page logs a policy error or any other.
  for (const route of [...BROCHURE, '/docs/', '/docs/install/mac/', '/docs/help/privacy/']) {
    test(`${route} allows the beacon and its reports, no other host, and logs no error`, async ({
      page,
    }) => {
      const { offsite, errors } = await watch(page, async () => {
        const response = await page.goto(route);
        expect(response?.status()).toBe(200);
        const policy = response?.headers()['content-security-policy'] ?? '';
        expect(hostsOf(policy)).toEqual(ANALYTICS_HOSTS);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      });
      expect(offsite).toEqual([]);
      expect(errors.filter((error) => /Content Security Policy/i.test(error))).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  for (const route of ['/', '/docs/']) {
    test(`${route} lets a stand-in beacon load from Cloudflare and report there`, async ({
      page,
    }) => {
      // Cloudflare's own script can't load here, so a stand-in served from its host does what it
      // does: it loads from static.cloudflareinsights.com and posts to cloudflareinsights.com.
      const reported: string[] = [];
      await page.route('https://static.cloudflareinsights.com/**', (request) =>
        request.fulfill({
          contentType: 'text/javascript',
          body: "fetch('https://cloudflareinsights.com/cdn-cgi/rum', { method: 'POST', body: '{}' }).then(() => { document.documentElement.dataset.beacon = 'sent'; });",
        }),
      );
      await page.route('https://cloudflareinsights.com/**', (request) => {
        reported.push(request.request().url());
        return request.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
      });
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(route);
      await page.evaluate(() => {
        const script = document.createElement('script');
        script.defer = true;
        script.src = 'https://static.cloudflareinsights.com/beacon.min.js/v1';
        document.body.append(script);
      });
      await expect(page.locator('html')).toHaveAttribute('data-beacon', 'sent');
      expect(reported).toEqual(['https://cloudflareinsights.com/cdn-cgi/rum']);
      expect(errors).toEqual([]);
    });
  }
});

test.describe('Usage data in the policy (PEN-137)', () => {
  test('the privacy policy says usage is recorded on the device and sent only with consent', async ({
    page,
  }) => {
    await page.goto('/privacy/');
    const policy = page.locator('article');
    await expect(policy.getByRole('heading', { name: 'Usage data' })).toBeVisible();
    for (const words of [
      'Recorded on your device, always.',
      'Sent only with your consent.',
      'keeps the events for 13 months, and note, input and tree events for 90 days, and no IP address',
      'only the developer reads them',
      'Delete My Shared Data',
      'reset your analytics ID',
      'penmoss analytics limits',
      'View Analytics Data',
      'DO_NOT_TRACK=1',
      'reads the active web page, selection, link or picture only when you explicitly clip it',
      'nothing is sent to a Penmoss server',
    ]) {
      await expect(policy).toContainText(words);
    }
    await expect(policy).not.toContainText('no analytics');
  });

  test('the help page on usage data shows what a batch holds, and what never is', async ({
    page,
  }) => {
    await page.goto('/docs/help/usage-data/');
    await expect(page.getByRole('heading', { level: 1, name: 'Usage data' })).toBeVisible();
    await expect(page.locator('main')).toContainText('Never recorded');
    await expect(page.locator('main')).toContainText('"kind": "command"');
  });

  // PEN-174: the window's size and layout are recorded, and the pages say so.
  test('the usage data page and both privacy pages name the window’s size and layout', async ({
    page,
  }) => {
    await page.goto('/docs/help/usage-data/');
    const help = page.locator('main');
    await expect(help).toContainText(
      /the window[’']s size each time it opens, resizes or goes full screen/,
    );
    await expect(help).toContainText(
      'sidebar, note panel, Full Width, light or dark, how many tabs',
    );
    await expect(help).toContainText('window sizes to the nearest 10 pixels');
    await expect(help).toContainText('"name": "window"');
    await page.goto('/docs/help/privacy/');
    await expect(page.locator('main')).toContainText(/the window[’']s size and layout/);
    await page.goto('/privacy/');
    await expect(page.locator('article')).toContainText('window’s size and layout');
  });

  // PEN-175: where the note, the sidebar and Settings are scrolled is recorded, and the pages say so.
  test('the usage data page lists Scroll, and both privacy pages name scrolling', async ({
    page,
  }) => {
    await page.goto('/docs/help/usage-data/');
    const help = page.locator('main');
    await expect(help.locator('tr').filter({ hasText: '0.42 of the way down' })).toContainText(
      'Scroll',
    );
    await expect(help).toContainText('rounded to hundredths');
    await expect(help).toContainText('Keep at Most');
    await page.goto('/docs/help/privacy/');
    await expect(page.locator('main')).toContainText('how far you scroll');
    await page.goto('/privacy/');
    await expect(page.locator('article')).toContainText(/how far you\s+scroll/);
  });

  // PEN-177: session detail (a note's shape, typing, typed lengths and the sidebar tree) is in
  // the standard set, and the pages say so, with keyed IDs, exact lengths and the new limits.
  test('the usage data page lists Note, Input and Tree, and both privacy pages name session detail', async ({
    page,
  }) => {
    await page.goto('/docs/help/usage-data/');
    const help = page.locator('main');
    for (const [kind, example] of [
      ['Note', 'li.t.2:31'],
      ['Input', 'never the characters themselves'],
      ['Tree', 'to show the open note'],
    ] as const) {
      await expect(help.locator('tr').filter({ hasText: example })).toContainText(kind);
    }
    await expect(help).toContainText('keyed ID');
    await expect(help).toContainText('which are exact (never the words)');
    await expect(help).toContainText('note, input and tree events for 90 days');
    await expect(help).toContainText('the words of a search (only its length)');
    await expect(help.locator('tr').filter({ hasText: 'events.max' })).toContainText(
      '500–2,000,000',
    );
    await expect(help).not.toContainText('5,000 events');
    await page.goto('/docs/help/privacy/');
    const docs = page.locator('main');
    await expect(docs).toContainText(
      'the shape of your notes and how much you type, never the words',
    );
    await expect(docs).toContainText('at most 200,000 events');
    await expect(docs).toContainText('a new key for its keyed IDs');
    await page.goto('/privacy/');
    const policy = page.locator('article');
    await expect(policy).toContainText(
      /the shape of your notes and how much you type, never\s+the words/,
    );
    await expect(policy).toContainText(/at most 200,000\s+events/);
    await expect(policy).toContainText('Effective December 15, 2026');
    // PEN-203: a kept browser's record, on the relay, and what it sends.
    await expect(policy).toContainText(/marked\s+as\s+from\s+a\s+browser,\s+with\s+its\s+system/);
  });
});
