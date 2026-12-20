/**
 * The relay's notebooks (T55, D48, PEN-192): the git-notebook engine over GitHub for each notebook
 * it serves, the local MCP server's tools on them through `NotebookRouter` (as `penmoss mcp` on a
 * Mac), and MCP's Streamable HTTP in front. Every notebook lives in one Durable Object, each in a
 * copy of its own: its own queue (one call at a time on it), its own stored copy and its own sync.
 *
 * Reads pull first when the notebook's last sync is older than `PULL_AFTER_MS`, so claude.ai sees
 * what the Mac pushed. Writes are saved at once and pushed `PUSH_AFTER_MS` after they settle (the
 * Durable Object's one alarm, set for the earliest push due), and `save_version` pushes at once.
 * Public and private repositories sync alike (D61). One notebook failing to sync leaves the
 * others serving.
 *
 * Each copy lists the relay as an agent session, claude.ai, in its notebook (PEN-197): Send to…
 * offers it, and the comment tools answer what was sent. The entry is refreshed on use, at most
 * every HEARTBEAT_MS, and by the alarm once a SESSION_BEAT_MS, so it is never taken for gone.
 */
import { usePictures } from '@penmoss/git-notebook/pictures';
import {
  GitNotebookEngine,
  type GitTransport,
  NotebookError,
  type NotebookErrorCode,
  NotebookOps,
  pendingCount,
} from '@penmoss/git-notebook';
import { GitHubTransport } from '@penmoss/git-notebook/github';
import {
  agentInstructions,
  LocalMcpServer,
  LocalNotebook,
  HEARTBEAT_MS,
  keepAgentSession,
  SlotQueue,
  PARSE_ERROR,
  rpcError,
  servedNames,
  type NotebookSet,
  type ServedNotebook,
} from '@penmoss/git-notebook/local';
import { notebookTag } from '@penmoss/core/note-ref';
import { mcpJson, mcpRefusal } from './answers';
import { SERVER_ICONS } from './icon';
import { placeKey, type NotebookPlace, type RelayConfig } from './config';
import { AppTokens, tokenSource } from './github-auth';
import { prefixOf } from './notebook-list';
import type { NotebookRow } from './notebooks';
import { BlobSecrets, BlobStorage, legacyCopyKeys, PrefixedBlobs, type Blobs } from './storage';
import {
  mergeAgentBlocks,
  mergeAgentKinds,
  notebookAgentSpecs,
  type AgentBlock,
  type AgentKind,
  type NotebookAgentSpecs,
} from '@penmoss/plugins/agent';
import { PluginRegistry } from '@penmoss/plugins/registry';
import { SHIPPED, SHIPPED_FOLDERS } from '@penmoss/plugins/shipped';
import { turnOn, type PluginStates } from '@penmoss/plugins/state';
import { renderBlock, type LaunchBlockBrowser } from './block-render';

// read_attachment scales pictures down with Photon (A1784), loaded on the first picture.
usePictures(() => import('@cf-wasm/photon'));

export const PULL_AFTER_MS = 15_000;
export const PUSH_AFTER_MS = 5_000;
const RETRY_AFTER_MS = 60_000;
/**
 * The repository no longer holds the copy's notebook: its history was replaced (an import that
 * starts the branch again) or another notebook is there. The copy is a cache (A821), so the relay
 * starts again from the repository instead of serving the old copy for good.
 */
const STALE_COPY: ReadonlySet<NotebookErrorCode> = new Set(['branch_gone', 'other_notebook']);

/** The relay's agent session, as Send to… lists it beside the label (PEN-197). */
export const SESSION_NAME = 'Penmoss relay';
/** The alarm refreshes the relay's session this often, used or not (PEN-197). */
export const SESSION_BEAT_MS = 24 * 60 * 60_000;

/** What `initialize` tells claude.ai: whose notebooks these are, and which. */
export function relayInstructions(
  owner: string,
  agentLabel: string,
  served: readonly ServedNotebook[],
): string {
  return agentInstructions({
    header: `These are the Penmoss notebooks of the user (${owner} on GitHub), reached through their relay: ${servedNames(served)}. Each notebook's notes are kept in its own git repository.`,
    several: true,
    meaning: false,
    commits: `Your edits are committed to each notebook's repository a few seconds after they settle, as an agent named "${agentLabel}", and the user sees them in Penmoss's History, where they can revert them.`,
    comments: `The user comments on passages of notes, and can send a thread to you with Send To… in Penmoss, where you are "${agentLabel}". Nothing tells you when one arrives: when the user asks about their comments, call list_comment_threads (sentToMe: true for the threads sent to you), read_comment_thread, then do what it asks with the edit tools and say so with reply_to_comment_thread, or resolve_comment_thread. create_comment_thread starts a thread of your own on a quoted passage. Comments are committed and pushed like edits.`,
  });
}

export interface RelayHost {
  readonly blobs: Blobs;
  /**
   * A file of one of Penmoss's own plugins (the app's assets: `app/plugins/<folder>/<path>`), or
   * null; absent where the relay has no app (PEN-296 T5).
   */
  readonly shippedFile?: (folder: string, path: string) => Promise<Uint8Array | null>;
  /** Cloudflare's Browser Rendering, where the relay has it: it draws the blocks agents make. */
  readonly launchBrowser?: LaunchBlockBrowser;
  /** Run `alarm()` at this time (replacing an earlier one). */
  scheduleSync(at: number): Promise<void>;
  readonly log: (text: string) => void;
  /**
   * Keeps a notebook's `notebook.json` id and name in the notebook list once its copy knows them
   * (A1706), so a relay built again names it before it opens: one added before names were kept,
   * or renamed since.
   */
  readonly keepName?: (key: string, id: string, name: string) => void;
}

export interface RelayOptions {
  readonly fetch?: typeof fetch;
  readonly clock?: () => number;
  /** Tests: the transport for each notebook instead of GitHub's. */
  readonly transport?: (place: NotebookPlace) => GitTransport;
  /** Backoff delays between GitHub transport retries in ms (tests pass `[0, 0]`). */
  readonly retryMs?: readonly number[];
}

interface Open {
  readonly engine: GitNotebookEngine;
  readonly notebook: LocalNotebook;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Where a copy's keys live in the relay's storage. */
export { prefixOf };

/** The key, in a copy's storage, of when it last synced. */
const SYNCED_AT = 'synced-at';

/** One notebook's copy: its engine over its repository, its queue and its sync. */
class Copy {
  private open: Open | null = null;
  private readonly queue = new SlotQueue();
  private lastSync = 0;
  private first: Promise<void> | null = null;
  private failedAt = -Infinity;
  /** Why its last first sync failed. */
  private failure: unknown = null;
  /** When it last synced, for the Notebooks page; 0 for never. */
  syncedAt = 0;
  /** What went wrong with its last sync or push, in a sentence; null when it went through. */
  problem: string | null = null;
  /** When its push is due, or null for none. */
  due: number | null = null;
  /** When its agent session is next refreshed by the alarm; null until the copy has opened. */
  beatDue: number | null = null;
  readonly blobs: PrefixedBlobs;

  constructor(
    readonly place: NotebookPlace,
    private readonly transport: GitTransport,
    private readonly relay: {
      readonly blobs: Blobs;
      readonly agentLabel: string;
      readonly clock: () => number;
      readonly log: (text: string) => void;
      readonly keepName?: (key: string, id: string, name: string) => void;
      readonly host: string;
      schedule(copy: Copy, at: number | null): Promise<void>;
      readonly shippedFile?: (folder: string, path: string) => Promise<Uint8Array | null>;
      readonly launchBrowser?: LaunchBlockBrowser;
    },
  ) {
    this.blobs = new PrefixedBlobs(relay.blobs, prefixOf(place));
    // Kept with the copy, so a relay built again (a new notebook list, an evicted object) still
    // knows when each notebook last synced.
    const synced = this.blobs.get(SYNCED_AT);
    this.syncedAt = synced ? Number(new TextDecoder().decode(synced)) || 0 : 0;
  }

  get fingerprint(): string {
    return `${placeKey(this.place)}:${this.relay.agentLabel}`;
  }

  /** The notebook's own file (`notebook.json`), once a sync has read it. */
  get info() {
    return this.open?.engine.info ?? null;
  }

  private log(text: string) {
    this.relay.log(`relay: ${this.place.repository}: ${text}`);
  }

  /** The name and id it was kept under, once told to the host. */
  private kept: string | null = null;

  /** Tells the host the notebook's id and name when the list doesn't have them yet (A1706). */
  keepName(): void {
    const info = this.info;
    if (!info) return;
    const said = `${info.id}\n${info.name}`;
    if (said === this.kept || `${this.place.id}\n${this.place.name}` === said) return;
    this.kept = said;
    this.relay.keepName?.(placeKey(this.place), info.id, info.name);
  }

  /**
   * Lists the relay as this notebook's claude.ai session when its entry is `every` old (PEN-197),
   * and sets when the alarm next refreshes it. True when it wrote the entry: a change to push.
   */
  private async listed(open: Open, every: number): Promise<boolean> {
    if (!open.engine.info) return false;
    const kept = await keepAgentSession(
      open.notebook,
      { label: this.relay.agentLabel, name: SESSION_NAME, host: this.relay.host },
      this.relay.clock(),
      every,
    );
    if (!kept) return false;
    this.beatDue = kept.lastSeen + SESSION_BEAT_MS;
    return kept.written;
  }

  /** The alarm's refresh of its session (PEN-197): pull, write the entry, and push it. */
  beat(): Promise<void> {
    return this.exclusive(async () => {
      const now = this.relay.clock();
      try {
        const open = await this.opened();
        if (!open.engine.info) {
          this.beatDue = now + SESSION_BEAT_MS;
          return;
        }
        // A relay built again learns when its entry was last seen (and lists one it lacks).
        if (this.beatDue === null && (await this.listed(open, Infinity))) {
          await open.engine.save();
          await this.syncNow(open.engine);
        }
        if (this.beatDue !== null && this.beatDue > now) return;
        const { engine } = await this.synced();
        if (await this.listed(open, HEARTBEAT_MS)) {
          await engine.save();
          await this.syncNow(engine);
        }
      } catch (error) {
        this.log(`its session couldn't be refreshed, trying again in an hour: ${message(error)}`);
        this.beatDue = now + HEARTBEAT_MS;
      }
    });
  }

  /** Its own plugins' names (its `.penmoss/plugins/`), or null before its first sync. */
  ownPlugins(): Promise<string[] | null> {
    return this.exclusive(async () => {
      const { engine } = await this.opened();
      if (!engine.info) return null;
      const registry = new PluginRegistry(SHIPPED, await engine.notebookPlugins(), {});
      return registry.plugins.filter((each) => !each.shipped).map((each) => each.manifest.name);
    });
  }

  /**
   * What plugins add for agents here (PEN-296 T5): Penmoss's own, and the notebook's own when its
   * owner turned them on for the relay (the Notebooks page's Plugins…). A block is drawn in
   * Browser Rendering where the relay has it.
   */
  agentSpecs(notebooks: readonly string[] | null): Promise<NotebookAgentSpecs> {
    return this.exclusive(async () => {
      const { engine } = await this.opened();
      if (!engine.info) return { kinds: [], blocks: [] };
      const sources = await engine.notebookPlugins();
      let states: PluginStates = {};
      for (const plugin of new PluginRegistry(SHIPPED, sources, {}).plugins) {
        // Penmoss's own are on here: the relay has no switch for them, so A1953's "off until
        // turned on" is the apps' (and the CLI's); the notebook's own when its owner said so.
        if (plugin.shipped || this.place.plugins) states = turnOn(states, plugin.manifest);
      }
      const registry = new PluginRegistry(SHIPPED, sources, states);
      const shippedFile = this.relay.shippedFile;
      const text = (bytes: Uint8Array | null) =>
        bytes === null ? null : new TextDecoder().decode(bytes);
      const specs = await notebookAgentSpecs(
        engine,
        registry,
        notebooks,
        shippedFile ? async (folder, path) => text(await shippedFile(folder, path)) : undefined,
      );
      const launch = this.relay.launchBrowser;
      if (!launch) return specs;
      const blocks = specs.blocks.map((spec): AgentBlock => {
        const plugin = registry.on().find((each) => spec.block.startsWith(`${each.id}/`));
        const manifest = plugin?.manifest.blocks.find(
          (each) => `${plugin.id}/${each.id}` === spec.block,
        );
        if (!plugin || !manifest) return spec;
        const folder = plugin.shipped ? SHIPPED_FOLDERS[plugin.id] : plugin.folder;
        if (folder === undefined) return spec;
        let bundle: Promise<ReadonlyMap<string, Uint8Array>> | null = null;
        const file = plugin.shipped
          ? (path: string) => shippedFile?.(folder, path) ?? Promise.resolve(null)
          : async (path: string) =>
              (await (bundle ??= engine.pluginBundle(folder))).get(path) ?? null;
        return Object.assign({}, spec, {
          render: async (source: string) => {
            const bytes = await renderBlock(launch, {
              editor: manifest.editor,
              picture: manifest.picture,
              source,
              file,
            });
            return bytes ? { bytes, ext: manifest.picture } : null;
          },
        });
      });
      return { kinds: specs.kinds, blocks };
    });
  }

  /** One thing at a time, on this copy. With `busy`, a queue not free in time is busy. */
  exclusive<T>(run: () => Promise<T>, busy?: { readonly waitMs: number; readonly name: string }) {
    return this.queue.run(run, busy);
  }

  private async opened(): Promise<Open> {
    if (this.open) return this.open;
    const stored = this.blobs.get('config');
    if (stored && new TextDecoder().decode(stored) !== this.fingerprint) {
      // Another notebook than the copy's: start again from the repository.
      this.blobs.clear();
      this.syncedAt = 0;
    }
    this.blobs.put('config', new TextEncoder().encode(this.fingerprint));
    const engine = await GitNotebookEngine.open({
      transport: this.transport,
      storage: new BlobStorage(this.blobs),
      secrets: new BlobSecrets(this.blobs),
      writer: { kind: 'agent', label: this.relay.agentLabel },
      clock: this.relay.clock,
      log: this.relay.log,
    });
    const notebook = new LocalNotebook(
      new NotebookOps(engine, this.relay.clock),
      this.relay.clock,
      // save_version: commit now, through the same checks as any sync.
      () => this.syncNow(engine).then(() => undefined),
      { side: 'mcp' },
    );
    this.open = { engine, notebook };
    return this.open;
  }

  private async syncNow(engine: GitNotebookEngine) {
    try {
      const report = await engine.sync();
      await engine.save();
      this.lastSync = this.relay.clock();
      this.syncedAt = this.lastSync;
      this.blobs.put(SYNCED_AT, new TextEncoder().encode(String(this.syncedAt)));
      this.problem = null;
      return report;
    } catch (error) {
      this.problem = message(error);
      throw error;
    }
  }

  /** Sync, starting again from the repository when it no longer holds the copy's notebook. */
  private async synced(): Promise<Open> {
    const open = await this.opened();
    try {
      await this.syncNow(open.engine);
      return open;
    } catch (error) {
      if (!(error instanceof NotebookError && STALE_COPY.has(error.code))) throw error;
      const dropped = Object.keys(open.engine.replica.state.dirty);
      this.log(
        `${error.message} Starting again from the repository` +
          (dropped.length ? `, dropping unpushed edits to ${dropped.join(', ')}.` : '.'),
      );
      this.open = null;
      this.blobs.clear();
      const fresh = await this.opened();
      await this.syncNow(fresh.engine);
      return fresh;
    }
  }

  /** `listed` on use (at most every HEARTBEAT_MS), saved, and its push scheduled. */
  private async listedAndSaved(open: Open): Promise<void> {
    const wrote = await this.listed(open, HEARTBEAT_MS);
    if (wrote) await open.engine.save();
    await this.relay.schedule(
      this,
      wrote || this.dirty(open.engine) ? this.relay.clock() + PUSH_AFTER_MS : this.due,
    );
  }

  private dirty(engine: GitNotebookEngine): boolean {
    const meta = engine.replica.state;
    return pendingCount(meta) > 0;
  }

  /**
   * Opened, and synced once if it never was: its name and short ids come from the repository. A
   * first sync that failed is tried again once a pull's interval has passed, not on every call.
   */
  ready(): Promise<void> {
    if (this.first === null && this.relay.clock() - this.failedAt >= PULL_AFTER_MS) {
      this.first = this.exclusive(async () => {
        const open = await this.opened();
        if (open.engine.info) {
          this.keepName();
          await this.listedAndSaved(open);
          return;
        }
        try {
          await this.synced();
          this.keepName();
          await this.listedAndSaved(open);
        } catch (error) {
          this.log(`the first sync failed: ${message(error)}`);
          this.failedAt = this.relay.clock();
          this.failure = error;
          this.first = null;
        }
      });
    }
    return this.first ?? Promise.resolve();
  }

  use<T>(
    write: boolean,
    run: (notebook: LocalNotebook) => Promise<T> | T,
    busy?: { readonly waitMs: number; readonly name: string },
  ): Promise<T> {
    return this.exclusive(async () => {
      const now = this.relay.clock();
      if (!(await this.opened()).engine.info && now - this.failedAt < PULL_AFTER_MS) {
        // It never synced, and its last try failed moments ago: say so again without asking GitHub.
        throw this.failure;
      }
      if (now - this.lastSync >= PULL_AFTER_MS) {
        try {
          await this.synced();
        } catch (error) {
          // A copy that never synced has nothing to serve; otherwise serve what is here.
          if (!(await this.opened()).engine.info) {
            this.failedAt = this.relay.clock();
            this.failure = error;
            throw error;
          }
          this.log(`sync failed, serving the copy: ${message(error)}`);
        }
      }
      const open = await this.opened();
      const { engine, notebook } = open;
      const out = await run(notebook);
      await this.listed(open, HEARTBEAT_MS);
      await engine.save();
      if (write || this.dirty(engine)) {
        await this.relay.schedule(this, this.relay.clock() + PUSH_AFTER_MS);
      }
      return out;
    }, busy);
  }

  /** Its push, when due: push what settled (and pull). */
  push(): Promise<void> {
    return this.exclusive(async () => {
      try {
        const { engine } = await this.synced();
        await this.relay.schedule(
          this,
          this.dirty(engine) ? this.relay.clock() + PUSH_AFTER_MS : null,
        );
      } catch (error) {
        this.log(`push failed, trying again in a minute: ${message(error)}`);
        await this.relay.schedule(this, this.relay.clock() + RETRY_AFTER_MS);
      }
    });
  }

  /**
   * Pushes what it holds before it goes (Remove… on the Notebooks page): throws when edits
   * stay unpushed, so the notebook is not dropped with them.
   */
  flush(): Promise<void> {
    return this.exclusive(async () => {
      if (!this.open && !this.blobs.get('meta')) return;
      const { engine } = await this.opened();
      if (!this.dirty(engine)) return;
      await this.synced();
      if (this.dirty((await this.opened()).engine)) {
        throw new Error('Some of its edits are still not pushed.');
      }
    });
  }

  /** Whether its stored copy holds edits not pushed (a restart forgets when they are due). */
  async pending(): Promise<boolean> {
    if (!this.open && !this.blobs.get('meta')) return false;
    return this.exclusive(async () => this.dirty((await this.opened()).engine));
  }
}

export class Relay {
  private readonly copies: readonly Copy[];
  private readonly server: LocalMcpServer;
  private readonly clock: () => number;

  constructor(
    config: RelayConfig,
    private readonly host: RelayHost,
    options: RelayOptions = {},
  ) {
    this.clock = options.clock ?? Date.now;
    const call = options.fetch ?? ((input, init) => fetch(input, init));
    const app = config.app
      ? new AppTokens({ app: config.app, api: config.api, fetch: call, clock: this.clock })
      : null;
    const relay = {
      blobs: host.blobs,
      agentLabel: config.agentLabel,
      clock: this.clock,
      log: host.log,
      host: '',
      ...(host.keepName ? { keepName: host.keepName } : {}),
      ...(host.shippedFile ? { shippedFile: host.shippedFile } : {}),
      ...(host.launchBrowser ? { launchBrowser: host.launchBrowser } : {}),
      schedule: (copy: Copy, at: number | null) => this.schedule(copy, at),
    };
    this.copies = config.notebooks.map(
      (place) =>
        new Copy(
          place,
          options.transport?.(place) ??
            new GitHubTransport({
              repository: place.repository,
              branch: place.branch,
              root: place.root,
              token: tokenSource(place.access, place.repository, app),
              author: {
                name: `${config.agentLabel} (Penmoss relay)`,
                email: 'relay@penmoss.invalid',
              },
              api: config.api,
              fetch: call,
              clock: this.clock,
              ...(options.retryMs ? { retryMs: options.retryMs } : {}),
            }),
          relay,
        ),
    );
    this.adoptLegacyCopy();
    const set: NotebookSet = {
      notebooks: () => this.served(),
      use: async (name, write, run, options) => {
        const copy = (await this.named()).get(name);
        if (!copy) throw new Error(`No notebook here is called “${name}”.`);
        return copy.use(
          write,
          run,
          options?.waitMs === undefined ? undefined : { waitMs: options.waitMs, name },
        );
      },
    };
    this.server = new LocalMcpServer(set, config.agentLabel, host.log, {
      title: 'Penmoss',
      icons: SERVER_ICONS,
      instructions: (served) => relayInstructions(config.owner, config.agentLabel, served),
      // What plugins add for agents, each notebook's (PEN-296 T5): Penmoss's own, and a
      // notebook's own where the owner turned them on for the relay.
      plugins: async () => {
        const named = await this.named();
        const kinds = new Map<string, readonly AgentKind[]>();
        const blocks = new Map<string, readonly AgentBlock[]>();
        for (const [name, copy] of named) {
          const specs = await copy.agentSpecs([name]).catch((error: unknown) => {
            host.log(`relay: ${name}'s plugins: ${message(error)}`);
            return { kinds: [], blocks: [] };
          });
          kinds.set(name, specs.kinds);
          blocks.set(name, specs.blocks);
        }
        return { kinds: mergeAgentKinds(kinds), blocks: mergeAgentBlocks(blocks) };
      },
    });
  }

  /**
   * The one copy kept before the relay served several notebooks (unprefixed keys): moved under
   * its notebook's prefix when that notebook is still served, so unpushed edits survive, and
   * dropped otherwise.
   */
  private adoptLegacyCopy(): void {
    const keys = legacyCopyKeys(this.host.blobs);
    if (keys.length === 0) return;
    const fingerprint = new TextDecoder().decode(this.host.blobs.get('config')!);
    const heir = this.copies.find((copy) => copy.fingerprint === fingerprint);
    this.host.blobs.transaction(() => {
      for (const key of keys) {
        if (heir) heir.blobs.put(key, this.host.blobs.get(key)!);
        this.host.blobs.delete(key);
      }
    });
    this.host.log(
      heir
        ? `relay: moved the stored copy of ${heir.place.repository} under its own key.`
        : 'relay: dropped the stored copy of a notebook no longer served.',
    );
  }

  /**
   * The served notebooks by name: the name in `notebook.json`, its repository added on a clash.
   * Claude's calls wait for each first sync; the Notebooks page doesn't (`named(false)`).
   */
  private async named(wait = true): Promise<ReadonlyMap<string, Copy>> {
    if (wait) await Promise.all(this.copies.map((copy) => copy.ready()));
    const base = (copy: Copy) => copy.info?.name ?? copy.place.name ?? copy.place.repository;
    const count = new Map<string, number>();
    for (const copy of this.copies) count.set(base(copy), (count.get(base(copy)) ?? 0) + 1);
    const repositories = new Map<string, number>();
    for (const copy of this.copies) {
      repositories.set(copy.place.repository, (repositories.get(copy.place.repository) ?? 0) + 1);
    }
    const named = new Map<string, Copy>();
    for (const copy of this.copies) {
      const name = base(copy);
      if (count.get(name)! === 1) {
        named.set(name, copy);
        continue;
      }
      const where =
        repositories.get(copy.place.repository)! > 1 ? placeKey(copy.place) : copy.place.repository;
      named.set(`${name} (${where})`, copy);
    }
    return named;
  }

  /** The repositories of the notebooks served. */
  repositories(): string[] {
    return this.copies.map((copy) => copy.place.repository);
  }

  /**
   * The notebooks, as the owner's Notebooks page lists them: nothing secret. It answers at once:
   * a notebook not synced yet starts its first sync, and shows no sync time until it lands (Add
   * Notebook's Setting Up asks again until then).
   */
  async rows(): Promise<NotebookRow[]> {
    for (const copy of this.copies) {
      copy.keepName();
      void copy.ready();
    }
    return [...(await this.named(false))].map(([name, copy]) => ({
      name,
      id: copy.info?.id ?? copy.place.id ?? null,
      key: placeKey(copy.place),
      repository: copy.place.repository,
      branch: copy.place.branch,
      root: copy.place.root,
      access: copy.place.access.kind,
      tokenEnd: copy.place.access.kind === 'token' ? copy.place.access.token.slice(-4) : null,
      syncedAt: copy.syncedAt || null,
      problem: copy.problem,
      plugins: copy.place.plugins === true,
    }));
  }

  /** A notebook's own plugins' names, for its Plugins page; null before its first sync. */
  async ownPlugins(key: string): Promise<string[] | null> {
    return (await this.copies.find((copy) => placeKey(copy.place) === key)?.ownPlugins()) ?? null;
  }

  /** Pushes a notebook's edits before it is removed; throws when they stay unpushed. */
  async flush(key: string): Promise<void> {
    await this.copies.find((copy) => placeKey(copy.place) === key)?.flush();
  }

  private async served(): Promise<ServedNotebook[]> {
    return [...(await this.named())].map(([name, copy]) => ({
      name,
      tag: copy.info ? notebookTag(copy.info.id) : null,
    }));
  }

  /** Sets a copy's push, and the alarm for the earliest push due. */
  private async schedule(copy: Copy, at: number | null): Promise<void> {
    copy.due = at;
    const next = this.nextAlarm();
    if (next !== Infinity) await this.host.scheduleSync(next);
  }

  /** The earliest push or session refresh due, of every copy. */
  private nextAlarm(): number {
    return Math.min(
      ...this.copies.map((each) => Math.min(each.due ?? Infinity, each.beatDue ?? Infinity)),
    );
  }

  /** The Durable Object's alarm: each notebook whose push is due pushes (and pulls), apart. */
  async alarm(): Promise<void> {
    const now = this.clock();
    await Promise.all(
      this.copies.map(async (copy) => {
        const due = copy.due === null ? await copy.pending() : copy.due <= now;
        if (due) await copy.push();
        if (copy.beatDue === null || copy.beatDue <= now) await copy.beat();
      }),
    );
    // An alarm early for every copy still leaves the next push or refresh due.
    const next = this.nextAlarm();
    if (next !== Infinity) await this.host.scheduleSync(next);
  }

  /** MCP's Streamable HTTP, answering with JSON (no server-sent stream, no sessions). */
  async handle(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return mcpRefusal(405, 'POST JSON-RPC messages to this endpoint.', { allow: 'POST' });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return mcpJson(400, rpcError(null, PARSE_ERROR, 'Parse error'));
    }
    const messages = Array.isArray(body) ? body : [body];
    const replies: object[] = [];
    for (const message of messages) {
      const reply = await this.server.handle(message);
      if (reply) replies.push(reply);
    }
    if (replies.length === 0) return new Response(null, { status: 202 });
    return mcpJson(200, Array.isArray(body) ? replies : replies[0]);
  }
}
