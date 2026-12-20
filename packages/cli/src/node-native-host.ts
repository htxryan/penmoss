/**
 * Node implementation of `penmoss native-host` (PEN-256 T3, A1909):
 * connects Chrome/Firefox native messaging stdin/stdout to `~/.penmoss` git clones (under
 * `lockNotebook`), per-browser extension writers, `@penmoss/core/clip-guard` picture fetching,
 * `penmoss://` deep links, and local `~/.penmoss` usage analytics.
 */
import { lookup } from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  envOptsOut,
  eventProblem,
  limitsOf,
  stateFor,
  type AnalyticsEvent,
  type EventKind,
} from '@penmoss/core/analytics';
import { CLIP_LIMITS, type ClipReason } from '@penmoss/core/clip';
import { ClipGuard, Collected, type Resolve } from '@penmoss/core/clip-guard';
import {
  decodeWire,
  encodeWire,
  isTransportOp,
  runTransportOp,
  type WriterRecord,
} from '@penmoss/git-notebook';
import { isTokenText } from '@penmoss/git-notebook/identity';
import { lockNotebook, redactRemote, remoteParts } from '@penmoss/git-notebook/node';
import type { AnalyticsIo, TokenStore } from './io';
import type { NativeHostHandler, NativeHostNotebook } from './native-host';
import { Clones, type ClonesOptions } from './notebooks/clone';
import { githubAccountOf } from './github-api';
import { NotebookRegistry } from './notebooks/registry';
import { nodeTokenStore } from './token-store';
import { VERSION } from './version';

const execFileAsync = promisify(execFile);
const PICTURE_BYTES = 20 * 1024 * 1024;
const CLIP_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

export interface NodeNativeHostOptions {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly uid?: number;
  readonly version?: string;
  readonly openUrl: (url: string) => Promise<boolean>;
  readonly analytics?: AnalyticsIo;
  readonly secrets?: TokenStore;
  readonly gitEnv?: Readonly<Record<string, string | undefined>>;
  readonly transport?: NonNullable<ClonesOptions['transport']>;
  readonly isAppRunning?: () => Promise<boolean>;
  readonly fetch?: typeof fetch;
  readonly resolveDns?: Resolve;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const defaultResolveDns: Resolve = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((each) => each.address);

async function defaultIsAppRunning(platform: NodeJS.Platform): Promise<boolean> {
  if (platform !== 'darwin') return false;
  try {
    await execFileAsync('/usr/bin/pgrep', ['-x', 'Penmoss'], { timeout: 1000 });
    return true;
  } catch {
    return false;
  }
}

async function readAtMost(response: Response, limit: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (declared > limit) {
    await response.body?.cancel();
    return null;
  }
  const body = new Collected(limit);
  const reader = response.body?.getReader() as
    { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } | undefined;
  if (!reader) return body.bytes();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return body.bytes();
    if (value && !body.add(value)) {
      await reader.cancel();
      return null;
    }
  }
}

const BROWSER_ID = /^[0-9a-f]{16,64}$/i;

/** Builds the Node-backed handler for `penmoss native-host`. */
export function nodeNativeHostHandler(options: NodeNativeHostOptions): NativeHostHandler {
  const secrets: TokenStore =
    options.secrets ??
    nodeTokenStore({
      platform: options.platform,
      env: options.env,
      ...(options.uid !== undefined ? { uid: options.uid } : {}),
      service: 'penmoss-git',
      file: join(options.home, 'credentials.json'),
      accepts: isTokenText,
    });
  const registry = new NotebookRegistry(options.home);
  const clones = new Clones(
    {
      home: options.home,
      env: options.env,
      ...(options.gitEnv ? { gitEnv: options.gitEnv } : {}),
      ...(options.transport ? { transport: options.transport } : {}),
      githubAccount: githubAccountOf(options.env),
    },
    secrets,
    registry,
  );
  clones.unattended = true;

  const http = options.fetch ?? fetch;
  const allowLocalClip = options.env['PENMOSS_TEST_CLIP_LOCAL'] === '1';
  const guard = new ClipGuard(options.resolveDns ?? defaultResolveDns, allowLocalClip);
  const writersDir = join(options.home, 'extension-writers');

  const writerRecordPath = (localId: string, browserId: string) => {
    const safeLocal = localId.replace(/[^A-Za-z0-9._-]/g, '_');
    const safeBrowser = browserId.replace(/[^0-9a-f]/gi, '');
    return join(writersDir, `${safeLocal}-${safeBrowser}.json`);
  };

  return {
    async hello() {
      const [reg, appRunning] = await Promise.all([
        registry.read(),
        (options.isAppRunning ?? (() => defaultIsAppRunning(options.platform)))(),
      ]);
      const notebooks: NativeHostNotebook[] = [];
      for (const entry of reg.notebooks) {
        const parts = remoteParts(entry.remote);
        const token = await clones.tokenOf(entry);
        notebooks.push({
          localId: entry.localId,
          notebookId: entry.notebookId ?? entry.localId,
          name: entry.notebookName ?? entry.name,
          create: false,
          remote: redactRemote(entry.remote),
          repository: parts ? `${parts.host}/${parts.path}` : entry.name,
          host: parts?.host ?? 'git',
          branch: entry.branch,
          dir: entry.dir,
          pushDelayS: 5,
          pullEveryMin: 1,
          sign: entry.sign !== false,
          author: null,
          hasToken: Boolean(token),
          filterIgnored: entry.filterIgnored ?? false,
        });
      }
      return {
        version: options.version ?? options.analytics?.fields.version ?? VERSION,
        appRunning,
        notebooks,
      };
    },

    async gitOp(localId, wireBase64) {
      const reg = await registry.read();
      const entry = reg.notebooks.find((n) => n.localId === localId);
      if (!entry) {
        return {
          wire: bytesToBase64(
            encodeWire({
              ok: false,
              error: { code: 'not_found', message: 'Notebook is not registered on this Mac.' },
            }),
          ),
        };
      }
      const decoded = decodeWire(base64ToBytes(wireBase64)) as { op?: unknown; args?: unknown };
      if (!isTransportOp(decoded?.op) || !Array.isArray(decoded.args)) {
        return {
          wire: bytesToBase64(
            encodeWire({ ok: false, error: { code: 'invalid', message: 'Unknown git op.' } }),
          ),
        };
      }
      const op = decoded.op;
      const args = decoded.args;
      try {
        await mkdir(clones.dir(entry), { recursive: true });
        const lock = await lockNotebook(clones.dir(entry), 'penmoss native-host', {
          waitMs: 10_000,
        });
        let value: unknown;
        try {
          const transport = clones.transportFor(entry);
          await transport.init();
          value = await runTransportOp(transport, op, args);
        } finally {
          await lock.release();
        }
        return { wire: bytesToBase64(encodeWire({ ok: true, value })) };
      } catch (error) {
        return {
          wire: bytesToBase64(
            encodeWire({
              ok: false,
              error: {
                code: 'git',
                message: error instanceof Error ? error.message : String(error),
              },
            }),
          ),
        };
      }
    },

    async writer(localId, browserId, call) {
      if (!BROWSER_ID.test(browserId)) {
        return { ok: false, error: { code: 'invalid_request', message: 'Invalid browser id.' } };
      }
      const action = call['action'];
      const secretKey = `ext-writer:${localId}:${browserId}`;
      const recordPath = writerRecordPath(localId, browserId);
      if (action === 'get') {
        const stored = await secrets.get(secretKey).catch(() => null);
        return { ok: true, value: stored?.token ?? null };
      }
      if (action === 'set') {
        const secret = call['secret'];
        if (typeof secret !== 'string' || !secret) {
          return { ok: false, error: { code: 'invalid_request', message: 'Missing secret.' } };
        }
        await secrets.set(secretKey, secret, 'auto');
        return { ok: true, value: secret };
      }
      if (action === 'resume') {
        const raw = await readFile(recordPath, 'utf8').catch(() => null);
        if (!raw) return { ok: true, value: null };
        try {
          return { ok: true, value: JSON.parse(raw) as WriterRecord };
        } catch {
          return { ok: true, value: null };
        }
      }
      if (action === 'keep') {
        const record = call['record'];
        if (!record || typeof record !== 'object') {
          return { ok: false, error: { code: 'invalid_request', message: 'Missing record.' } };
        }
        await mkdir(writersDir, { recursive: true, mode: 0o700 });
        await writeFile(recordPath, `${JSON.stringify(record)}\n`, { mode: 0o600 });
        return { ok: true, value: null };
      }
      return { ok: false, error: { code: 'invalid_request', message: 'Unknown writer action.' } };
    },

    async clipPicture(address) {
      if (!address || address.length > CLIP_LIMITS.address) {
        return { ok: false, reason: 'scheme' satisfies ClipReason };
      }
      const signal = AbortSignal.timeout(CLIP_LIMITS.pictureMs);
      let url = address;
      try {
        for (let hop = 0; ; hop += 1) {
          const early = await guard.check(url);
          if (early) return { ok: false, reason: early };
          const response = await http(url, {
            redirect: 'manual',
            headers: { accept: 'image/*', 'user-agent': CLIP_USER_AGENT },
            signal,
          });
          const location = response.headers.get('location');
          if (response.status >= 300 && response.status < 400 && location) {
            await response.body?.cancel();
            if (hop >= CLIP_LIMITS.redirects) return { ok: false, reason: 'redirects' };
            url = new URL(location, url).href;
            continue;
          }
          if (response.status < 200 || response.status >= 300) {
            await response.body?.cancel();
            return { ok: false, reason: 'status', status: response.status };
          }
          const bytes = await readAtMost(response, PICTURE_BYTES);
          if (!bytes) return { ok: false, reason: 'size' };
          return { ok: true, base64: bytesToBase64(bytes) };
        }
      } catch {
        return { ok: false, reason: signal.aborted ? 'timeout' : 'network' };
      }
    },

    async open(target) {
      const opened = await options.openUrl(target);
      return { opened };
    },

    analytics(call) {
      // Usage analytics forwarding to local ~/.penmoss store: returns status or records events.
      const analytics = options.analytics;
      if (!analytics) return Promise.resolve(null);
      if (call['op'] === 'status') {
        const file = analytics.readConsent();
        return Promise.resolve({
          consent: file.consent,
          ask: file.consent === null,
          install: file.install,
          sharingSince: file.sharingSince,
          optedOut: false,
        });
      }
      if (call['op'] === 'record' && Array.isArray(call['events'])) {
        const store = analytics.openStore();
        try {
          const consent = analytics.readConsent();
          const state = stateFor(consent.consent, envOptsOut(options.env));
          const now = analytics.now();
          let seq = 1;
          const valid: AnalyticsEvent[] = [];
          for (const raw of call['events'] as unknown[]) {
            if (!raw || typeof raw !== 'object') continue;
            const ev = raw as Record<string, unknown>;
            if (typeof ev['kind'] !== 'string' || typeof ev['name'] !== 'string') continue;
            const candidate: AnalyticsEvent = {
              session: typeof ev['session'] === 'string' ? ev['session'] : `ext-${now}`,
              seq: seq++,
              at: typeof ev['at'] === 'number' ? ev['at'] : now,
              client: 'extension',
              actor: 'person',
              version: analytics.fields.version,
              channel: analytics.fields.channel,
              os: analytics.fields.os,
              osVersion: analytics.fields.osVersion,
              kind: ev['kind'] as EventKind,
              name: ev['name'],
              props:
                ev['props'] && typeof ev['props'] === 'object'
                  ? (ev['props'] as Record<string, string | number | boolean>)
                  : {},
            };
            if (eventProblem(candidate) === null) valid.push(candidate);
          }
          if (valid.length > 0) {
            store.insert(valid.map((event) => ({ event, state })));
            store.pruneNow(limitsOf(consent), now);
          }
        } finally {
          store.close();
        }
        return Promise.resolve({ ok: true });
      }
      return Promise.resolve(null);
    },
  };
}

/** Reads raw byte chunks from `process.stdin` for `penmoss native-host`. */
export async function* stdinByteChunks(): AsyncIterable<Uint8Array> {
  for await (const chunk of process.stdin) {
    yield chunk instanceof Uint8Array ? chunk : Buffer.from(chunk as string);
  }
}

/** Writes one binary frame to `process.stdout`, respecting backpressure. */
export function writeStdoutBytes(bytes: Uint8Array): Promise<void> {
  return new Promise((resolve, reject) => {
    process.stdout.write(bytes, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}
