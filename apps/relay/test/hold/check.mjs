import { chromium } from '@playwright/test';
const S = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto('http://localhost:29376/app/');
await p.getByRole('button', { name: 'My Computer' }).click();
const welcome = p.getByRole('button', { name: 'Get Started' });
const app = p.getByRole('button', { name: /^Search( Notes)?$/ }).first();
await welcome.or(app).waitFor({ timeout: 30000 });
if (await welcome.isVisible()) {
  await welcome.click();
  await p.getByText('Open an Existing Notebook').click();
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByTestId('first-run-repo-pick').click();
  await p.getByRole('button', { name: 'Open Personal' }).click();
}
const share = p.getByRole('button', { name: 'Don’t Share' });
await share.or(app).first().waitFor({ timeout: 60000 });
if (await share.isVisible()) await share.click();
await app.waitFor({ timeout: 60000 });
await p.waitForTimeout(1500);
await p.screenshot({ path: `${S}/web-2.png` });
await b.close();
