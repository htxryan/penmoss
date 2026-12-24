/**
 * This app's binary as the `penmoss` CLI (T54, A992): `Penmoss --penmoss-cli <args>` runs the
 * CLI with the person's arguments, stdin and stdout, and exits with its code. No window, no Dock
 * icon, no single-instance lock and none of the app's data: it is the CLI, with the CLI's own
 * files (`~/.penmoss`, its keychain items). Electron's run-as-Node fuse stays off (A224), so the
 * binary runs only this code, never a script someone hands it.
 */
import { spawn } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { app } from 'electron';
import { killGitOnSignals, nodeIo, run } from '@penmoss/cli/node';
import { channelOf } from '@penmoss/analytics';
import { penmossHome } from '@penmoss/core/node/home';
import { NodeMeaning } from '@penmoss/embed';
import { CLI_FLAG } from './local-agents';
import { forkModel } from './model-fork';
import { modelPort, restAfterFrom } from './model-port';
import { previewPage, registerPreviewScheme } from './page-preview';

app.dock?.hide();
// preview_page's pages (PEN-335), served from memory: the scheme is set up before ready.
registerPreviewScheme();
// Its offscreen window is the CLI's only one: closing it must not quit the CLI (Electron's
// default when the last window closes), which would drop preview_page's answer.
app.on('window-all-closed', () => undefined);
// Chromium's own log lines (a helper process starting as the CLI exits) are not the CLI's output.
app.commandLine.appendSwitch('log-level', '3');
app.commandLine.appendSwitch('disable-gpu');

const bundle = resolve(process.execPath, '..', '..', '..');
const inCliBundle = basename(bundle) === 'Penmoss CLI.app';
// From the CLI bundle (A1339), Chromium's sandboxed helpers (GPU, network service) can't read the
// frameworks the bundle links outside itself, and crash at once (the GPU's takes the CLI with
// it). The CLI loads no web content, so their sandbox protects nothing it renders: they run
// without it. The app itself keeps its sandbox.
if (inCliBundle) app.commandLine.appendSwitch('no-sandbox');
// None of the app's data: Chromium's own folder (Local State, the network service's databases,
// GPU caches, Crashpad) is not the app's either, so an MCP server running while Penmoss starts
// never holds the files the app's browser process opens.
app.setPath('userData', join(app.getPath('temp'), 'Penmoss CLI'));

// `penmoss cat … | head` closes the pipe early: that is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') app.exit(typeof process.exitCode === 'number' ? process.exitCode : 0);
  else throw error;
});

/**
 * The old path's safety net (PEN-121): an agent added before the CLI bundle still runs the app's
 * own binary, `Penmoss.app/Contents/MacOS/Penmoss --penmoss-cli`, which checks in with
 * LaunchServices as Penmoss itself. Opening Penmoss (the Dock, the Finder, `open`) may then reach
 * this process instead of starting the app: LaunchServices sends it the reopen (`activate`). It
 * starts the real app (`open -n`: a new instance, which becomes the app or hands off to the
 * running one through its single-instance lock), and goes on serving its agent.
 */
if (app.isPackaged && process.platform === 'darwin' && bundle.endsWith('.app') && !inCliBundle) {
  let last = 0;
  app.on('activate', () => {
    const now = Date.now();
    if (now - last < 5_000) return;
    last = now;
    process.stderr.write(
      'penmoss: opening Penmoss for you. This agent runs the app itself as its CLI: add it again from Settings → Agents.\n',
    );
    const child = spawn('/usr/bin/open', ['-n', bundle], { detached: true, stdio: 'ignore' });
    child.on('error', () => undefined);
    child.unref();
  });
}

// A git notebook's git children die with the CLI, even when it is stopped by a signal.
killGitOnSignals();

const at = process.argv.indexOf(CLI_FLAG);
// How to run the CLI again, for a sync detached to outlive this run: the arguments up to the
// switch (in development, the app's folder first).
const self = process.argv.slice(1, at + 1).map((arg) => (arg === '.' ? app.getAppPath() : arg));

// Search by meaning (T75, A1152): onnxruntime-web's WASM is bundled beside this file (dist/ort),
// inside app.asar. `penmoss mcp` runs the model in a process of its own while it is used (A2060).
const meaning = new NodeMeaning({
  home: penmossHome(),
  wasmPaths: join(__dirname, 'ort'),
  host: async () => {
    await app.whenReady();
    return modelPort(forkModel());
  },
  ...restAfterFrom(process.env),
});

// Usage analytics (PEN-137): the CLI's and its MCP server's events carry the app's version.
const analytics = {
  version: app.getVersion(),
  channel: channelOf(app.getVersion(), app.isPackaged),
};

// Penmoss's own plugins' files, beside the web bundle in app.asar: their views in agents' chats.
const shippedPlugins = join(__dirname, 'web', 'plugins');

void run(
  process.argv.slice(at + 1),
  nodeIo({ self, meaning, analytics, shippedPlugins, previewPage }),
).then(
  (code) => app.exit(code),
  (error: unknown) => {
    process.stderr.write(`penmoss: ${error instanceof Error ? error.message : String(error)}\n`);
    app.exit(1);
  },
);
