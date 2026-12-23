// Temporary, never merged: the apostrophe walk the browser and the Mac app share.
import type { Page } from '@playwright/test';

export const APOS_SEED = {
  name: 'Personal',
  notes: [
    { title: 'Ryan’s List', markdown: 'It’s here, and that’s fine. She said “so” too.' },
    { title: "Ryan's Other Page", markdown: "It's typed with a straight one." },
    { title: 'Elsewhere', markdown: 'Start here.' },
    { title: 'Rain Gauge', markdown: 'Nothing to match.' },
  ],
};

export async function walk(
  page: Page,
  ids: readonly string[],
  open: (id: string) => Promise<unknown>,
  shot: (name: string) => Promise<unknown>,
) {
  const print = (...a: unknown[]) => console.log('[apos]', ...a.map((x) => JSON.stringify(x)));
  page.setDefaultTimeout(10_000);
  const body = page.getByTestId('note-body').locator('.ProseMirror');
  const title = page.getByTestId('note-title');
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      print(name, await fn());
    } catch (e) {
      print('STEP FAILED', name, String((e as Error).message).slice(0, 400));
      await shot(`fail-${name}`).catch(() => {});
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(300);
  };
  const options = async (dialog: string, typed: string) => {
    const quick = page.getByRole('dialog', { name: dialog });
    await quick.getByRole('combobox').fill('');
    await quick.getByRole('combobox').pressSequentially(typed, { delay: 40 });
    await page.waitForTimeout(400);
    return quick.getByRole('option').allInnerTexts();
  };
  await open(ids[2]!);
  await body.waitFor();
  await body.click();
  await step('1-quick-open-straight', async () => {
    await page.keyboard.press('ControlOrMeta+KeyP');
    const found = await options('Quick Open', "ryan's l");
    await shot('1-quick-open-straight');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    return { found, opened: await title.inputValue() };
  });
  await step('2-quick-open-curly', async () => {
    await page.keyboard.press('ControlOrMeta+KeyP');
    const found = await options('Quick Open', 'ryan’s o');
    await shot('2-quick-open-curly');
    return { found };
  });
  await step('3-palette', async () => {
    await page.keyboard.press('Escape');
    await title.click();
    await page.keyboard.press('ControlOrMeta+KeyK');
    const found = await options('Command Palette', "today's");
    await shot('3-palette');
    return { found };
  });
  await step('4-link', async () => {
    await open(ids[2]!);
    await page.waitForTimeout(900);
    await body.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.press('End');
    await page.keyboard.type(" [[ryan's l", { delay: 60 });
    await page.waitForTimeout(700);
    await shot('4-link-menu');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(700);
    await shot('4-link-made');
    return { body: await body.innerText(), html: (await body.innerHTML()).slice(0, 600) };
  });
  await step('5-find', async () => {
    await open(ids[0]!);
    await page.waitForTimeout(900);
    await body.click();
    await page.keyboard.press('ControlOrMeta+KeyF');
    const count = page.getByTestId('find-count');
    const out: Record<string, unknown> = {};
    const look = async (name: string, query: string) => {
      await page.getByTestId('find-query').fill('');
      await page.getByTestId('find-query').pressSequentially(query, { delay: 40 });
      await page.waitForTimeout(400);
      out[name] = [
        query,
        await count.textContent(),
        await page.locator('.pm-find-match').allInnerTexts(),
      ];
      await shot(`5-find-${name}`);
    };
    await look('apostrophe', "it's");
    await look('quotes', '"so"');
    await page.getByTestId('find-options').click();
    await page.getByTestId('find-option-matchCase').click();
    await look('match-case', "It's");
    return out;
  });
}
