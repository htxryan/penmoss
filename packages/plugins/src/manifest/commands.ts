import { checkWhen, ITEM_ID, type Checker } from './checker';
import type { CommandManifest } from './types';

export function parseCommands(
  check: Checker,
  root: Record<string, unknown>,
  kindIds: ReadonlySet<string>,
): CommandManifest[] {
  const commands: CommandManifest[] = [];
  check.array(root, 'commands').forEach((value, i) => {
    const field = `commands[${i}]`;
    const command = check.object(value, field);
    if (!command) return;
    const commandId = check.string(command, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as comment-element',
    });
    const title = check.title(command, 'title', field, 60);
    const when = checkWhen(check, command['when'], `${field}.when`, kindIds);
    const keywords = check.strings(command['keywords'], `${field}.keywords`);
    if (commandId && title) {
      commands.push({
        id: commandId,
        title,
        ...(when ? { when } : {}),
        ...(keywords ? { keywords } : {}),
      });
    }
  });
  check.unique(
    commands.map((c) => c.id),
    'commands',
  );
  return commands;
}
