/**
 * Mac-specific usage analytics wiring (PEN-137): `macFields`, file-backed keeping in `~/.penmoss`
 * over the worker-thread store protocol, and `watchConsent`. Host behaviour (stamper, consent
 * transitions, sending/backoff, limits, session refs) is tested in `@penmoss/analytics`.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newConsentFile, type ConsentFile } from '@penmoss/analytics';
import {
  AnalyticsStore,
  readConsentFile,
  updateConsentFile,
  writeConsentFile,
} from '@penmoss/analytics/node';
import { Analytics, macFields, watchConsent } from '../../src/analytics';
import { StoreHost, type HostMessage } from '../../src/analytics-host';
import { WorkerStore } from '../../src/analytics-store';

const NOW = Date.UTC(2026, 10, 19, 12);
const BASE = 'http://127.0.0.1:8799';

const cleanups: Array<() => void | Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function desktopWorld(options: { consent?: Partial<ConsentFile> } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'penmoss-analytics-'));
  const consentPath = join(home, 'analytics.json');
  if (options.consent) writeConsentFile({ ...newConsentFile(), ...options.consent }, consentPath);
  const store = AnalyticsStore.open(':memory:');
  const channel = new MessageChannel();
  const host = new StoreHost(
    store,
    (reply) => channel.port2.postMessage(reply),
    { 'events.days': 7, 'events.max': 5000 },
    { now: () => NOW },
  );
  channel.port2.on('message', (message: HostMessage) => host.handle(message));
  const client = new WorkerStore(channel.port1);
  const analytics = new Analytics({
    consentPath,
    store: client,
    env: {},
    base: BASE,
    fields: macFields({
      version: '0.2.2',
      packaged: true,
      platform: 'darwin',
      systemVersion: '15.1.2',
    }),
    hasNotebook: () => Promise.resolve(true),
    logs: {
      bytes: () => Promise.resolve(2048),
      preview: () => Promise.resolve(4096),
      apply: () => Promise.resolve(),
    },
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ accepted: 1, dropped: 0, refused: [] }), { status: 202 }),
      ),
    now: () => NOW,
    session: '0123456789abcdef',
  });
  cleanups.push(async () => {
    await analytics.close(50);
    await host.close();
    channel.port1.close();
    channel.port2.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { analytics, client, consentPath };
}

describe('macFields', () => {
  it('reads the Mac’s fields from the build: dev, Alpha or stable, and major.minor', () => {
    const fields = (version: string, packaged: boolean) =>
      macFields({ version, packaged, platform: 'darwin', systemVersion: '26.0.1' });
    expect(fields('0.1.0', false)).toMatchObject({ channel: 'dev', osVersion: '26.0' });
    expect(fields('0.2.2-alpha.1185', false)).toMatchObject({ channel: 'dev' });
    expect(
      macFields({ version: '0.2.2', packaged: true, platform: 'linux', systemVersion: '6.1' }),
    ).toMatchObject({ os: 'linux', osVersion: '6.1' });
    expect(fields('0.2.2-alpha.1185', true)).toMatchObject({
      channel: 'alpha',
      version: '0.2.2-alpha.1185',
    });
    expect(fields('0.2.2', true)).toMatchObject({ channel: 'stable', client: 'mac' });
    expect(fields('v45', true).version).toBe('0.0.0');
  });
});

describe('fileKeeping and worker wiring', () => {
  const NOTE = '01JB7Q3V6M8K2T9RZ4XN5C1HPD';

  it('keeps the ref key beside the consent file, rotates it on reset, and persists consent', async () => {
    const w = desktopWorld();
    w.analytics.recordPage([
      {
        kind: 'note',
        name: 'open',
        props: { how: 'open', titleChars: 12, shape: ['h1:12'] },
        refs: { note: NOTE },
        at: NOW,
      },
    ]);
    const keyPath = join(dirname(w.consentPath), 'analytics-key');
    const firstKey = readFileSync(keyPath, 'utf8').trim();
    expect(firstKey).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(w.consentPath, 'utf8')).not.toContain(firstKey);
    expect(JSON.stringify(await w.analytics.status())).not.toContain(firstKey);

    await w.analytics.answer('yes');
    expect(readConsentFile(w.consentPath).consent).toBe('yes');

    const beforeRef = w.analytics.refOf('note', NOTE);
    await w.analytics.resetId();
    expect(readFileSync(keyPath, 'utf8').trim()).not.toBe(firstKey);
    expect(w.analytics.refOf('note', NOTE)).not.toBe(beforeRef);
  });

  it('reloads a CLI reset and key renewal from disk', async () => {
    const w = desktopWorld({ consent: { consent: 'yes', sharingSince: NOW } });
    const old = w.analytics.refOf('note', NOTE);
    updateConsentFile((file) => ({ ...file, install: 'f'.repeat(32) }), w.consentPath);
    rmSync(join(dirname(w.consentPath), 'analytics-key'));
    await w.analytics.reload();
    expect((await w.analytics.status()).install).toBe('f'.repeat(32));
    expect(w.analytics.refOf('note', NOTE)).not.toBe(old);
  });

  it('watches the consent file so an atomic rename is seen', async () => {
    const w = desktopWorld();
    const seen = vi.fn();
    const watcher = watchConsent(w.consentPath, seen, 20, 50);
    cleanups.push(() => watcher.close());
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(seen).not.toHaveBeenCalled();
    updateConsentFile((file) => ({ ...file, consent: 'yes' }), w.consentPath);
    await vi.waitFor(() => expect(seen).toHaveBeenCalled(), { timeout: 5000 });
  });
});
