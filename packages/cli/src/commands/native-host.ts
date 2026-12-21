/**
 * `penmoss native-host` (PEN-256 T3, A1909): WebExtension native messaging host over stdin/stdout,
 * spawned by Chrome/Chromium and Firefox-based browsers via `Penmoss CLI.app --penmoss-cli native-host`.
 */
import type { Command } from '../command';
import { CliError, EXIT } from '../errors';
import { serveNativeHost } from '@penmoss/core/extension/native';

export const nativeHost: Command = {
  name: 'native-host',
  summary: 'Run the browser extension native messaging host on stdin/stdout',
  usage: ['native-host'],
  description: [
    'Runs the WebExtension native messaging host over stdin and stdout.',
    'Invoked automatically by Chrome, Edge, Brave, Arc, Firefox, and other supported browsers when connected from Settings → Browser Extension.',
  ],
  flags: [],
  async run(context) {
    const host = context.io.nativeHost;
    if (!host) {
      throw new CliError(EXIT.ERROR, 'Native messaging host is unavailable here.', 'unsupported');
    }
    await serveNativeHost({
      input: host.input(),
      write: (frame) => host.write(frame),
      handler: host.handler,
    });
  },
};
