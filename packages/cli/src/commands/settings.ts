/** settings: showing or changing a notebook’s settings. */
import { UsageError } from '../args';
import type { Command } from '../command';
import { ApiError, CliError, EXIT } from '../errors';

/** A value typed on the command line: true and false are booleans, anything else text. */
function settingValue(text: string): string | boolean {
  if (text === 'true') return true;
  if (text === 'false') return false;
  return text;
}

export const settings: Command = {
  name: 'settings',
  onNotebook: 'change',
  summary: 'Show or change your settings',
  usage: ['settings', 'settings <key>', 'settings <key> <value>', 'settings <key> --reset'],
  description: [
    'Shows the notebook’s settings (those not listed have their defaults), one of them, or changes one as the apps do. A notebook keeps timeZone (e.g. America/Chicago), template.daily and template.weekly; the apps’ own settings (theme.id, theme.mode, capture.destination, note.fullWidth) are refused (exit 3). --reset brings back its default.',
    'A change is checked with the apps’ rules; if the setting changed on another device since this command read it, nothing changes (exit 5).',
  ],
  flags: [{ name: 'reset', type: 'boolean', description: 'Bring back the setting’s default' }],
  examples: [
    'penmoss settings',
    'penmoss settings theme.mode dark',
    'penmoss settings timeZone --reset',
  ],
  async run(context) {
    const [key, value] = context.args(['key', 'value'], 2);
    const reset = context.bool('reset');
    const now = (await context.read((notebook) => notebook.settings())).settings;
    if (key === undefined) {
      if (reset) throw new UsageError('--reset needs a key');
      context.emit({ settings: now }, () =>
        Object.keys(now).length === 0
          ? 'Every setting has its default.'
          : Object.entries(now)
              .filter(([name]) => !name.startsWith('theme.custom.'))
              .map(([name, each]) => `${name}  ${JSON.stringify(each)}`),
      );
      return;
    }
    if (value === undefined && !reset) {
      context.emit({ key, value: now[key] ?? null }, () =>
        key in now ? JSON.stringify(now[key]) : `${key} has its default.`,
      );
      return;
    }
    if (value !== undefined && reset) throw new UsageError('give a value or --reset, not both');
    const next = reset ? null : settingValue(value!);
    try {
      const reply = await context.write((notebook) =>
        notebook.changeSettings({ set: { [key]: next }, base: { [key]: now[key] ?? null } }),
      );
      context.emit({ key, value: reply.settings[key] ?? null, changed: reply.changed }, () =>
        reset ? `${key} has its default again.` : `${key} is ${JSON.stringify(next)}.`,
      );
    } catch (error) {
      if (error instanceof ApiError && error.code === 'invalid_setting') {
        throw new CliError(EXIT.REFUSED, error.message, error.code, error.details, error.hints);
      }
      throw error;
    }
  },
};
