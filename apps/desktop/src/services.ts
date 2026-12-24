/**
 * The main process's services (T50, T54, T57, T64, T76, T81, T82): git notebooks, the owner
 * check, Auto-Update and its release notes, search by meaning, the person's GitHub token, GitHub
 * browsing and sign-in, and agents on this Mac. Each is made once, as the app starts; main.ts
 * and the IPC handlers (ipc/*.ts) use them. Each tells every window of its changes itself.
 */
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { app, net, safeStorage, shell, systemPreferences, utilityProcess } from 'electron';
import { limitsOf } from '@penmoss/analytics';
import { analyticsBase, consentPath, eventsPath, readConsentFile } from '@penmoss/analytics/node';
import { penmossHome as resolvePenmossHome } from '@penmoss/core/node/home';
import { setMeaningEnabled } from '@penmoss/embed';
import { AdminCheck, runHelper } from './admin-check';
import {
  agentNotebooks,
  fromProcess,
  type CloneData,
  type CloneProcess,
  type CloneTask,
} from './agent-clone';
import { AiProviders } from './ai-provider';
import { Analytics, macFields, watchConsent } from './analytics';
import { WorkerStore } from './analytics-store';
import { config, dataFile, log, logAt, logFile, mac } from './app-state';
import { boundedExec } from './bounded-exec';
import { broadcast } from './broadcast';
import { weighOffMain } from './commit-check';
import { EmbeddingService } from './embedding-service';
import { FeedbackFiler } from './feedback-filer';
import { GitNotebooks } from './git-notebooks';
import { GitProcessFile } from './git-processes';
import { GitHubBrowseHost } from './github-browse-host';
import { redirectFetch } from './redirect-fetch';
import { DeviceSignIn } from './github-device-sign-in';
import { chromiumInit } from './chromium-init';
import { GitHubToken } from './github-token';
import { cliCommand, keptLoginPath, LocalAgents, loginShellPath } from './local-agents';
import { userShell } from './login-path';
import { forkModel } from './model-fork';
import { START_MODEL } from './model-port';
import { NativeHostInstaller } from './native-host-install';
import { ReleaseNotes } from './release-notes';
import { createSettingRecorder, type SettingRecorder } from './setting-events';
import { createSealer } from './sealing';
import { sshHostResolver, workerGits } from '@penmoss/git-notebook/system-git';
import { Updates, updateMode } from './updater';

/** Every request main makes for the page goes through Chromium's network stack, as it takes one. */
const chromiumFetch = (url: string | URL | Request, init?: RequestInit) =>
  net.fetch(url instanceof Request ? url : String(url), chromiumInit(init));

/**
 * Touch ID or the Mac's password before an owner check on a git notebook (removing it, Delete
 * for good; T41, D34, A504, A855), never a plain confirmation: Touch
 * ID itself where the Mac has it, else the signed helper in the app, which only answers with its
 * exit code.
 */
const adminCheck = new AdminCheck({
  helper: config.authHelper,
  run: runHelper,
  // Main's own checks ask Touch ID itself where the Mac has it (T50, A855); the suite's stand-in
  // answers them all.
  touchId:
    mac && !config.testAuthHelper
      ? {
          can: () => systemPreferences.canPromptTouchID(),
          prompt: (reason) => systemPreferences.promptTouchID(reason),
        }
      : null,
});
// --- git notebooks (T50 G3, G5; A853–A857) ---

/** One keychain sealer shared by gitNotebooks, githubToken, and aiProviders (sealing.ts). */
const sealer = createSealer(safeStorage, {
  platform: process.platform,
  allowBasicText: config.allowBasicTextStorage,
});
export const gitNotebooks = new GitNotebooks({
  dir: app.getPath('userData'),
  seal: sealer.seal,
  unseal: sealer.unseal,
  ownerCheck: (words) => adminCheck.confirmOwn(words),
  platform: process.platform,
  // An SSH alias's real host, for Open on GitHub (A1565), bounded through Desktop's process group.
  resolveSshHost: sshHostResolver((args) =>
    boundedExec({ command: 'ssh', args, timeoutMs: 3000, env: process.env }),
  ),
  // A big commit's logs are read in a worker thread of their own (A2045).
  weigh: (weight) =>
    weighOffMain(
      weight,
      (workerData) => new Worker(join(__dirname, 'commit-check-worker.cjs'), { workerData }),
      log,
    ),
  // Commits default to the account's no-reply address, never git's private email (PEN-399).
  githubAccount: (_entry, token) => githubBrowse.account(token),
  ...(config.gitEnv ? { gitEnv: config.gitEnv } : {}),
  log,
  onChange: () => {
    broadcast('gitChanged');
    // Every agent on this Mac reaches every notebook in the app (D52).
    void localAgents.ensureAll();
    // The log's scrubber learns a new notebook's name; the one-time question may be due now.
    refreshKnown();
    void analytics.changed();
  },
});
/**
 * Release notes for Settings → Updates (PEN-108): fetched from beside the channel's update feed
 * on every check and when Settings asks, at most once an hour, and kept in userData.
 */
export const releaseNotes = new ReleaseNotes({
  mode: () => updateMode(app.isPackaged, process.resourcesPath),
  dir: app.getPath('userData'),
  log,
  onChange: (file) => broadcast('updatesNotesChanged', file),
});
/** Auto-Update from GitHub Releases, Stable or Alpha (T64 item 2, A1196): no token. */
export const updates = new Updates({
  mode: () => updateMode(app.isPackaged, process.resourcesPath),
  version: () => config.testVersion ?? app.getVersion(),
  dir: app.getPath('userData'),
  log,
  onChange: (state) => {
    if (state.phase === 'checking') void releaseNotes.refresh(state.channel);
    broadcast('updatesChanged', state);
  },
  // Settings → Updates (PEN-175), once saved, by main's one recorder for the settings it writes.
  recordSetting: (name, value) => recordSetting(name, value),
});
/** The CLI's `~/.penmoss` (A992): agents' clones, and search by meaning's model and vectors. */
const penmossHome = resolvePenmossHome();
/**
 * Search by meaning (T76, A1152, A1157, A1158): the embedding service in a utilityProcess, which
 * downloads the model unless the setting is off, holds the indexing lease and answers the
 * page's queries. Main relays the page's named calls to it and restarts it after a crash.
 */
export const meaning =
  config.testMeaning === 'off'
    ? null
    : new EmbeddingService({
        writeSetting: async (enabled) => {
          await mkdir(penmossHome, { recursive: true });
          await setMeaningEnabled(penmossHome, enabled);
        },
        fork: () => {
          const child = utilityProcess.fork(join(__dirname, 'embed-utility.cjs'), [], {
            serviceName: 'Penmoss Semantic Search',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: {
              ...process.env,
              PENMOSS_HOME: penmossHome,
              ...(config.testMeaning === 'no-download' ? { PENMOSS_MEANING_DOWNLOAD: '0' } : {}),
            },
          });
          const forward = (chunk: Buffer) => {
            for (const line of chunk.toString('utf8').split('\n')) if (line.trim()) log(line);
          };
          child.stdout?.on('data', forward);
          child.stderr?.on('data', forward);
          // Only main can start a process: the service asks for the model's, and gets its port.
          child.on('message', (message) => {
            if (message === START_MODEL) child.postMessage(START_MODEL, [forkModel()]);
          });
          return child;
        },
        onStatus: (status) => broadcast('meaningChanged', status),
        log,
      });
/**
 * The person's own GitHub token (T57, A1010–A1012): Send feedback is filed with it from here.
 * Sealed like the git tokens. Updates no longer need it (A1196).
 */
export const githubToken = new GitHubToken({
  dir: app.getPath('userData'),
  seal: sealer.seal,
  unseal: sealer.unseal,
  fetch: chromiumFetch,
  api: config.githubApi,
  log,
  onChange: () => {
    broadcast('githubTokenChanged');
    refreshKnown();
  },
});
/** Send Feedback issue filing and deduplication ledger, separated from token storage (PEN-406). */
export const feedbackFiler = new FeedbackFiler({
  dir: app.getPath('userData'),
  token: () => githubToken.token(),
  noteProblem: (problem) => githubToken.noteProblem(problem),
  fetch: chromiumFetch,
  api: config.githubApi,
  log,
});
/**
 * AI Descriptions' providers (PEN-161, A1656): the Anthropic key sealed like the GitHub token, and
 * Claude Code on this Mac, run only when the person chose it.
 */
export const aiProviders = new AiProviders({
  dir: app.getPath('userData'),
  seal: sealer.seal,
  unseal: sealer.unseal,
  fetch: chromiumFetch,
  exec: boundedExec,
  loginPath: () => loginShellPath(userShell()),
  api: config.anthropicApi,
  log,
  onChange: () => broadcast('aiChanged'),
});
/**
 * Add a Git Notebook's GitHub browsing (T81, A1163–A1165): git's own credential, asked for on
 * each call, sent only to the GitHub API base; the page sees repositories and folders.
 */
export const githubBrowse = new GitHubBrowseHost({
  fetch: chromiumFetch,
  redirects: redirectFetch,
  api: config.githubApi,
  gitEnv: config.gitEnv,
  // Penmoss's own sign-in when git has none (T82, A1171).
  penmossToken: (login) => githubToken.token(login),
  onPenmossRefused: (login) => githubToken.refused(login),
});
/**
 * Sign in with GitHub (T82, A1170): the device flow for Penmoss's OAuth app. The token goes to
 * the GitHub Token store; the page sees the code to enter and the outcome.
 */
export const githubSignIn = new DeviceSignIn({
  fetch: chromiumFetch,
  clientId: config.githubClientId,
  web: config.githubWeb,
  // The suite's fake GitHub (unpackaged builds only) opens no browser: it is only logged.
  openExternal: (url) =>
    config.githubWeb ? Promise.resolve(log(`sign-in page ${url}`)) : shell.openExternal(url),
  keep: async (token) => {
    const login = await githubBrowse.loginOf(token);
    return { kept: await githubToken.saveSignedIn(token, login), login };
  },
  onChange: (state) => broadcast('githubSignInChanged', state),
  log,
});
/**
 * Agents on this Mac with no account (T54, A992–A994): the `penmoss` command, which is this binary
 * with `--penmoss-cli`, and agents' clones of a git notebook in the CLI's own `~/.penmoss`.
 */
/** The terminal's PATH, asked of the login shell as the app starts and kept (A1124). */
export const loginPath = keptLoginPath(() => loginShellPath(userShell()));
/**
 * The command every agent and the `penmoss` script are given: a packaged Mac app's CLI bundle
 * (PEN-121), so no MCP server checks in with LaunchServices as Penmoss itself.
 */
const cli = cliCommand({
  exe: app.getPath('exe'),
  appPath: app.getAppPath(),
  packaged: app.isPackaged,
  platform: process.platform,
});
const agentsHome = {
  home: penmossHome,
  ...(config.gitEnv ? { gitEnv: config.gitEnv } : {}),
};
const cloneProcess = (task: CloneTask): CloneProcess => {
  const child = utilityProcess.fork(join(__dirname, 'agent-clone-process.cjs'), [], {
    serviceName: 'Penmoss Agent Copy',
    stdio: 'ignore',
  });
  // Not in its arguments or environment, which other programs can read: it may hold a token.
  child.postMessage({ ...agentsHome, task } satisfies CloneData);
  return child;
};
export const localAgents = new LocalAgents({
  cli: cli.cli,
  oldCli: cli.old,
  home: config.testHome ?? homedir(),
  shell: userShell(),
  loginPath: loginPath.get,
  notebooks: () => ({
    ...agentNotebooks(agentsHome),
    // A whole first sync each, never on the main thread (A2037).
    add: (input) => fromProcess(cloneProcess({ add: input }), workerGits),
    sync: (name) => fromProcess(cloneProcess({ sync: name }), workerGits),
  }),
  notebook: (localId) => gitNotebooks.forAgent(localId),
  all: () => gitNotebooks.forAgents(),
  ownerCheck: (words) => adminCheck.confirmOwn(words),
  log,
});
/** Browser extension native messaging host manifests on this Mac (PEN-256, A1910). */
export const nativeHostInstaller = new NativeHostInstaller({
  home: config.testHome ?? homedir(),
  penmossHome,
  cli: cli.cli,
});
/** Every git a git notebook runs, so a crashed run's leftovers die at the next launch (A853). */
export const gitProcesses = new GitProcessFile(dataFile('git-processes.json'), { log });

// --- usage analytics and the log file (PEN-137) ---

const analyticsEnv = { ...process.env, PENMOSS_HOME: penmossHome };

const analyticsConsent = consentPath(analyticsEnv);

/**
 * The usage record's worker thread (`analytics-worker.cjs`, beside boot.cjs): it owns
 * `~/.penmoss/analytics/events.db`, so SQLite never runs on the main thread. Should it fail to
 * start, the app goes on with nothing recorded.
 */
function startStoreWorker(): WorkerStore {
  const limits = limitsOf(readConsentFile(analyticsConsent));
  const report = (message: string) => logAt('warn', message, 'analytics');
  try {
    const worker = new Worker(join(__dirname, 'analytics-worker.cjs'), {
      workerData: { path: eventsPath(analyticsEnv), limits },
    });
    worker.unref();
    return new WorkerStore(worker, report);
  } catch (error) {
    report(`analytics worker did not start: ${String(error)}`);
    const none = {
      postMessage: () => {
        throw new Error('no worker');
      },
      on: () => none,
    };
    return new WorkerStore(none, report);
  }
}

/**
 * Usage analytics (PEN-137): the answer in `~/.penmoss/analytics.json` (shared with the CLI and the
 * MCP server), the record in the worker, sending to t.penmoss.app (the suite's stand-in with
 * `PENMOSS_ANALYTICS_URL`, unpackaged builds only) only with consent.
 */
export const analytics = new Analytics({
  consentPath: analyticsConsent,
  store: startStoreWorker(),
  env: process.env,
  base: analyticsBase({ PENMOSS_ANALYTICS_URL: config.analyticsUrl ?? undefined }),
  fields: macFields({
    version: config.testVersion ?? app.getVersion(),
    packaged: app.isPackaged,
    platform: process.platform,
    systemVersion: process.getSystemVersion(),
  }),
  hasNotebook: () => gitNotebooks.list().then((list) => list.length > 0),
  logs: {
    bytes: () => logFile.bytes(),
    preview: (limits) => logFile.preview(limits),
    apply: (limits) => logFile.apply(limits),
  },
  onChange: (status) => broadcast('analyticsChanged', status),
  log: (message) => logAt('info', message, 'analytics'),
  fetch: chromiumFetch,
});

/** Main's one recorder for the settings it writes itself (PEN-175). */
export const recordSetting: SettingRecorder = createSettingRecorder((kind, name, props) => {
  analytics.record(kind, name, props);
});

/** The CLI's `penmoss analytics on|off|reset|limits` show in Settings → Privacy at once. */
export const consentWatcher = { close: () => undefined } as { close(): void };

/** Starts analytics once the app is ready: the worker, the send timer, the watcher. */
export function startAnalytics(): void {
  analytics.start();
  const watcher = watchConsent(analyticsConsent, () => void analytics.reload());
  consentWatcher.close = () => watcher.close();
  refreshKnown();
}

/**
 * What the log file's scrubber knows (scrub #1): the GitHub logins and the notebooks' names,
 * repositories and branches, read again when they change.
 */
function refreshKnown(): void {
  void Promise.all([
    gitNotebooks.list().catch(() => []),
    githubToken.logins().catch(() => [] as string[]),
  ]).then(([notebooks, logins]) => {
    logFile.setKnown({
      login: logins[0] ?? null,
      notebooks: notebooks.flatMap((notebook) => [
        notebook.name,
        ...(notebook.pendingName ? [notebook.pendingName] : []),
      ]),
      repositories: notebooks.flatMap((notebook) => [notebook.repository, notebook.remote]),
      branches: notebooks.map((notebook) => notebook.branch),
      names: logins.slice(1),
    });
  });
}
