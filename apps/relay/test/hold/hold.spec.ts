import { test } from '@playwright/test';
import { relayE2ePort } from '../../../../scripts/checkout-ports.mjs';
test('hold the relay open', async () => {
  console.log(`RELAY READY http://localhost:${relayE2ePort()}/app/`);
  await new Promise(() => {});
});
