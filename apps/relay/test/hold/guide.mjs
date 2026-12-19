import { chromium } from '@playwright/test';
const [f, out] = process.argv.slice(2);
const b = await chromium.launch(); const errs = [];
for (const [w,h,n] of [[1280,900,'d'],[390,844,'p']]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', e => errs.push(e.message));
  await p.goto('file://' + f); await p.waitForTimeout(800);
  await p.locator('.row[data-id=t1] .pf[data-p=M]').click();
  await p.locator('.row[data-id=t1] .pf.note').click();
  await p.locator('#n-t1').fill('sidebar icon misaligned');
  await p.screenshot({ path: `${out}/guide-${n}.png` });
  console.log(n, await p.locator('#ptext').textContent(), await p.evaluate(()=>document.documentElement.scrollWidth));
}
console.log('errors', errs); await b.close();
