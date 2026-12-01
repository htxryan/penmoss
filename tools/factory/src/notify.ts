/** A Mac notification about a card (F20): from a run's host and from a merge alike. */
import type { FactoryConfig } from './config.ts';
import type { Exec } from './exec.ts';
import { cardLink } from './ui/link.ts';

/**
 * Shows a notification about the card. It is a courtesy: one that can't be shown never stops
 * the work, and is only logged. terminal-notifier (optional, docs/factory.md) opens the card in
 * the Factory UI on click; when it isn't installed or the UI isn't running, osascript shows a
 * plain one.
 */
export async function notify(
  exec: Exec,
  config: FactoryConfig,
  issue: number,
  title: string,
  message: string,
  log: (line: string) => void,
): Promise<void> {
  const tried = (cmd: string, args: string[]) =>
    exec(cmd, args).then(
      (result) => result.code === 0,
      () => false,
    );
  const link = cardLink(config, issue);
  if (
    link &&
    (await tried('terminal-notifier', ['-title', title, '-message', message, '-open', link]))
  )
    return;
  const quoted = (t: string) => `"${t.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  if (
    !(await tried('osascript', [
      '-e',
      `display notification ${quoted(message)} with title ${quoted(title)}`,
    ]))
  )
    log(`couldn't show the notification "${title}"`);
}
