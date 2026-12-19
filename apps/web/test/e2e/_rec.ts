// Temporary recording helper for the manual testing guide (not committed).
import { appendFileSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

const OUT = process.env['REC_OUT'] ?? '/tmp/rec';

export async function caption(page: Page, text: string, tone: 'step' | 'ok' | 'fail' = 'step') {
  await page
    .evaluate(
      ({ text, tone }) => {
        let el = document.getElementById('__rec_cap');
        if (!el) {
          el = document.createElement('div');
          el.id = '__rec_cap';
          el.setAttribute('aria-hidden', 'true');
          el.style.cssText =
            'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;max-width:min(92vw,1100px);padding:12px 20px;border-radius:10px;font:600 20px/1.35 -apple-system,system-ui,sans-serif;color:#fff;pointer-events:none;box-shadow:0 6px 24px rgba(0,0,0,.35);text-align:center';
          document.documentElement.appendChild(el);
        }
        el.style.background = tone === 'fail' ? '#b3261e' : tone === 'ok' ? '#1f6f43' : 'rgba(20,24,21,.92)';
        el.textContent = text;
      },
      { text, tone },
    )
    .catch(() => undefined);
}

export function stepper(page: Page, item: string, platform: 'B' | 'M') {
  return async function step(id: string, text: string, fn: () => Promise<void>, hold = 1400) {
    await caption(page, `${id.toUpperCase()} · ${text}`);
    await page.waitForTimeout(900);
    try {
      await fn();
      await page.waitForTimeout(hold);
      await caption(page, `✓ ${id.toUpperCase()} · ${text}`, 'ok');
      appendFileSync(`${OUT}/results.jsonl`, JSON.stringify({ item, id, platform, ok: true }) + '\n');
    } catch (error) {
      const msg = String((error as Error).message ?? error).replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0]!.slice(0, 160);
      await caption(page, `✗ ${id.toUpperCase()} · ${msg}`, 'fail');
      await page.screenshot({ path: `${OUT}/fail-${id}.png` }).catch(() => undefined);
      const aria = await page.locator('body').ariaSnapshot().catch(() => '');
      writeFileSync(`${OUT}/fail-${id}.txt`, `${String((error as Error).message)}\n\n${aria}`);
      appendFileSync(
        `${OUT}/results.jsonl`,
        JSON.stringify({ item, id, platform, ok: false, note: msg }) + '\n',
      );
    }
    await page.waitForTimeout(900);
  };
}
