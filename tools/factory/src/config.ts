/**
 * The factory's configuration (`tools/factory/factory.config.json`): which
 * board it watches, the status names it moves cards between, its slots and
 * its model aliases. Parsed once at start; a bad file is a typed error, never
 * a half-read config. One schema (`CONFIG_FILE`, schema.ts) gives both the check and the type.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  bool,
  custom,
  int,
  list,
  object,
  oneOf,
  optional,
  record,
  str,
  type Infer,
} from './schema.ts';

export type AgentName = 'claude' | 'opencode';
export type Platform = 'web' | 'mac' | 'android';

export const PLATFORMS: readonly Platform[] = ['web', 'mac', 'android'];

/** Claude Code's `--effort` levels. */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];

const AGENTS = ['claude', 'opencode'] as const satisfies readonly AgentName[];

const SLOT = object({
  id: int(1),
  portBlock: int(1),
  emulatorPort: int(1),
  adbServerPort: int(1),
  avd: str(),
});
export type SlotConfig = Infer<typeof SLOT>;

const STATUS_NAMES = object({
  pick: str(),
  planning: str(),
  working: str(),
  review: str(),
  done: str(),
});
type StatusNames = Infer<typeof STATUS_NAMES>;

const MODEL_ALIAS = object({
  agent: oneOf(AGENTS, 'must be claude or opencode'),
  model: str(),
  /** Claude only: the session's `--effort`. Unset, Claude Code's default applies. */
  effort: optional(oneOf(EFFORTS, `must be one of ${EFFORTS.join(', ')}`)),
});

const AGENT_SHAPE = { bin: str(), defaultModel: str() };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The config file, checked in this order: the first problem is the one reported. */
const CONFIG_FILE = object({
  /** `owner/name` of the repository the factory's pull requests go to. */
  repo: str().refine((r) => /^[\w.-]+\/[\w.-]+$/.test(r), 'must look like owner/name'),
  /** Where the cards live (LD1): GitHub's Project 8 or Linear's Penmoss team. */
  tracker: oneOf(['github', 'linear'], 'must be github or linear'),
  github: object({
    project: object({ owner: str(), number: int(1) }),
    status: STATUS_NAMES,
    /** The project's single-select field that means "waiting on Ryan" (R23). */
    blockedField: str(),
  }),
  linear: object({
    /** The team's issue key, `PEN`: issue PEN-36 is number 36. */
    team: str().refine((t) => /^[A-Z][A-Z0-9]{0,6}$/.test(t), 'must be a team key such as PEN'),
    /**
     * Ryan's Linear user ID: the only user whose words count as instructions (R14). Empty until
     * `task factory:linear:check` prints it; the factory won't start on Linear without it.
     */
    owner: custom<string>(
      (v) => typeof v === 'string' && (v === '' || UUID.test(v)),
      "must be Ryan's Linear user ID, or empty until it's known",
    ),
    /** The host-only file with the factory app's credentials; never in a sandbox (LD4). */
    envFile: str(),
    /** The keychain item holding Ryan's own Linear key, for the Factory UI's writes. */
    keychainItem: str(),
    /** The label that means "waiting on Ryan" (R23, LD3). */
    blockedLabel: str(),
    status: STATUS_NAMES,
  }),
  /** The GitHub login whose PR comments and reviews count as instructions (R14). */
  owner: str(),
  planning: object({ agentMaySkipTrivial: bool(), skipLabel: str() }),
  review: object({ commentQuietMinutes: int() }),
  /**
   * The GitHub App the factory pushes and opens PRs as (A1222): its slug, and the host-only file
   * with its ID and private key's path.
   */
  publisher: object({ login: str(), envFile: str() }),
  /** The R2 bucket proof is uploaded to, its public domain, and the host-only key file (A1223). */
  proof: object({
    bucket: str(),
    publicUrl: str().refine((u) => u.startsWith('https://'), 'must be an https:// URL'),
    envFile: str(),
  }),
  envFile: str(),
  stateDir: str(),
  branchPrefix: str(),
  /** The label that lets the factory act on a card at all; without it, hands off (A1296). */
  optInLabel: str(),
  pollSeconds: int(10),
  /** How often the updater looks at main for factory changes; 0 turns it off (A1293). */
  autoUpdateMinutes: int(0),
  maxConcurrent: int(1),
  rounds: object({ gateFix: int(), ciRepair: int() }),
  timeouts: object({
    agentMinutes: int(1),
    proofMinutes: int(1),
    ciMinutes: int(1),
    /** The gate's install and its check, each (F2); waiting for a heavy-job slot doesn't count. */
    gateMinutes: int(1),
  }),
  slots: list(SLOT),
  /**
   * The Mac proof's test VM (F7, F10): its Tart name, and how many hours a run waits for it to
   * take the proof (tart missing, the VM not made or busy, a boot that fails) before it stops,
   * Blocked, with the reason. Until then the run waits without failing or using a round.
   */
  macProof: object({
    // It names files in /tmp and goes into the VM script's environment.
    vm: str().refine(
      (vm) => /^[A-Za-z0-9._-]+$/.test(vm),
      'must be a Tart VM name (letters, digits, . _ -)',
    ),
    waitHours: int(1),
  }),
  agents: object({
    claude: object({
      ...AGENT_SHAPE,
      /**
       * The config folder of the factory's own claude.ai login, which gives each agent session a
       * chat in the Claude app (A1287). Without one, sessions run on the setup token, with no chat.
       */
      login: optional(
        custom<string>((v) => typeof v === 'string' && v !== '', 'must be a folder path'),
      ),
    }),
    opencode: object(AGENT_SHAPE),
  }),
  models: record(MODEL_ALIAS),
  ui: object({ port: int(1024), doneDays: int(1) }),
  /** Host toolchains mounted read-only into every sandbox (F17). */
  toolchain: object({ jdk: str(), androidSdk: str(), playwrightBrowsers: str() }),
});

export type TrackerName = Infer<typeof CONFIG_FILE>['tracker'];

export type FactoryConfig = Infer<typeof CONFIG_FILE> & {
  /** The active tracker's status names (resolved from `github` or `linear`). */
  readonly status: StatusNames;
  /** The active tracker's Blocked: Project 8's field, or Linear's label (R23). */
  readonly blockedField: string;
};

export type ConfigResult =
  | { readonly ok: true; readonly config: FactoryConfig }
  | { readonly ok: false; readonly error: string };

const DEFAULT_CONFIG_PATH = new URL('../factory.config.json', import.meta.url);

/**
 * The slot `--slot <id>` names, or the first one without the flag; for a slot the config lacks,
 * what to tell the person instead.
 */
export function slotFrom(
  config: FactoryConfig,
  args: readonly string[],
): { readonly slot: SlotConfig } | { readonly error: string } {
  const flag = args.indexOf('--slot');
  if (flag >= 0 && args[flag + 1] === undefined) return { error: 'no slot given after --slot' };
  const asked = flag >= 0 ? args[flag + 1] : undefined;
  const id = asked === undefined ? (config.slots[0]?.id ?? 1) : Number(asked);
  const slot = config.slots.find((s) => s.id === id);
  return slot
    ? { slot }
    : { error: `no slot ${String(asked)} (slots: ${config.slots.map((s) => s.id).join(', ')})` };
}

/** Expands a leading `~/` to the home folder; other paths are returned as they are. */
export function expandHome(path: string, home: string = homedir()): string {
  return path === '~' ? home : path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

export function loadConfig(path: string | URL = DEFAULT_CONFIG_PATH): ConfigResult {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { ok: false, error: `can't read ${String(path)}: ${(error as Error).message}` };
  }
  return parseConfig(raw);
}

/** Checks the shape of a parsed config file and names the first problem it finds. */
export function parseConfig(raw: unknown): ConfigResult {
  const problems: string[] = [];
  if (CONFIG_FILE.check(raw, 'config', problems)) {
    // Each agent's default model must be one of its own aliases.
    const parsed = raw as Infer<typeof CONFIG_FILE>;
    for (const name of AGENTS) {
      const target = parsed.models[parsed.agents[name].defaultModel];
      if (!target || target.agent !== name)
        problems.push(
          `config.agents.${name}.defaultModel must name a ${name} alias in config.models`,
        );
    }
  }
  const [first] = problems;
  if (first !== undefined) return { ok: false, error: first };
  const parsed = raw as Infer<typeof CONFIG_FILE>;
  const active =
    parsed.tracker === 'linear'
      ? { status: parsed.linear.status, blockedField: parsed.linear.blockedLabel }
      : { status: parsed.github.status, blockedField: parsed.github.blockedField };
  return { ok: true, config: { ...parsed, ...active } };
}
