/**
 * What every command gets: its parsed arguments, the git notebook it runs on (its notes API,
 * `LocalNotebook`, under the clone's lock), and output that is human-readable by default and one
 * JSON document with `--json`.
 */
import type { LocalNotebook } from '@penmoss/git-notebook/local';
import { UsageError, type FlagSpec, type FlagValue } from './args';
import { apiErrorOf } from './errors';
import type { Io, NotebookSession } from './io';

export interface Command {
  readonly name: string;
  /** One line for `penmoss --help`. */
  readonly summary: string;
  /** The usage lines after `penmoss `. */
  readonly usage: readonly string[];
  /** Paragraphs for `penmoss <command> --help`. */
  readonly description: readonly string[];
  readonly flags: readonly FlagSpec[];
  readonly examples?: readonly string[];
  /**
   * A command that runs on a git notebook (T50 G2, #150; T59, A1050): locally, then one sync. A
   * `read` syncs first only, so it shows the latest; a `change` syncs before and after, so it is
   * pushed. It takes `--notebook` and `--no-sync`.
   */
  readonly onNotebook?: 'read' | 'change';
  /** For a 'read' command, whether these arguments change the notebook after all (`plugin install`). */
  readonly changes?: (
    positionals: readonly string[],
    flags: Readonly<Record<string, FlagValue>>,
  ) => boolean;
  /** Subcommands for a grouped command (`group()`), for help and parity checks. */
  readonly subcommands?: readonly Subcommand[];
  run(context: Context): Promise<void>;
}

export class Context {
  constructor(
    readonly io: Io,
    readonly positionals: readonly string[],
    readonly flags: Readonly<Record<string, FlagValue>>,
    /** The git notebook a note command runs on (`--notebook`, or the only one, A1050). */
    readonly session: NotebookSession | null = null,
  ) {}

  /** This context for a subcommand: the positionals after its name (`prop rename <from> <to>`). */
  after(count = 1): Context {
    return new Context(this.io, this.positionals.slice(count), this.flags, this.session);
  }

  get json(): boolean {
    return this.flags['json'] === true;
  }

  /** ANSI styling: only on a terminal, and never with NO_COLOR. */
  get color(): boolean {
    return this.io.stdout.isTTY && !this.io.env['NO_COLOR'];
  }

  string(name: string): string | undefined {
    return this.flags[name] as string | undefined;
  }

  number(name: string): number | undefined {
    return this.flags[name] as number | undefined;
  }

  list(name: string): string[] {
    return (this.flags[name] as string[] | undefined) ?? [];
  }

  bool(name: string): boolean {
    return this.flags[name] === true;
  }

  /**
   * Reads the notebook (A820): only a note command, which runs on a notebook, has one. Its
   * refusals become `ApiError`s with their exit codes.
   */
  async read<T>(read: (notebook: LocalNotebook) => T | Promise<T>): Promise<T> {
    if (!this.session) throw new Error('this command runs on no notebook');
    try {
      return await read(this.session.notebook);
    } catch (error) {
      throw apiErrorOf(error);
    }
  }

  /**
   * Changes the notebook, as `read` reads it. The clone is saved after the change, and after a
   * refusal too, before the command goes on (B1 of #165): a command killed during the sync that
   * follows loses nothing; the next sync sends it.
   */
  async write<T>(change: (notebook: LocalNotebook) => T | Promise<T>): Promise<T> {
    if (!this.session) throw new Error('this command runs on no notebook');
    const session = this.session;
    let result: T;
    try {
      result = await change(session.notebook);
    } catch (error) {
      const refusal = apiErrorOf(error);
      if (refusal !== error) await session.save();
      throw refusal;
    }
    await session.save();
    return result;
  }

  /** Writes the result: `data` as JSON with `--json`, else the human lines. */
  emit(data: unknown, human: () => string | readonly string[]): void {
    if (this.json) {
      this.io.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
      return;
    }
    const text = human();
    const lines = typeof text === 'string' ? text : text.join('\n');
    if (lines) this.io.stdout.write(lines.endsWith('\n') ? lines : `${lines}\n`);
  }

  /** A note for people on stderr (never in the way of `--json` on stdout). */
  note(text: string): void {
    this.io.stderr.write(`${text}\n`);
  }

  /** Exactly `count` positionals (or between min and max), named for the usage error. */
  args(names: readonly string[], optional = 0): string[] {
    const min = names.length - optional;
    if (this.positionals.length < min) {
      throw new UsageError(`missing ${names[this.positionals.length]}`);
    }
    if (this.positionals.length > names.length) {
      throw new UsageError(`unexpected argument “${this.positionals[names.length]}”`);
    }
    return [...this.positionals];
  }

  /**
   * Markdown to send: `-` (a positional, or a flag's value) reads stdin,
   * `--text` gives it inline. With neither it is a usage error: stdin is never
   * read implicitly, so an open pipe never hangs a command (A167, A168).
   */
  async content(options: { readonly dash: boolean; readonly what: string }): Promise<string> {
    const text = this.string('text');
    if (options.dash && text !== undefined) {
      throw new UsageError('give the content once: either - (stdin) or --text');
    }
    if (text !== undefined) return text;
    if (options.dash) return this.io.stdin.read();
    throw new UsageError(
      `no ${options.what}: pass - to read it from stdin (e.g. echo "…" | penmoss …), or --text "…"`,
    );
  }
}

/** One subcommand of a group (`penmoss prop rename`): its name, and whether it changes the notebook. */
export interface Subcommand {
  readonly name: string;
  /** Older names it still answers to, never listed. */
  readonly aliases?: readonly string[];
  /** For a group that runs on a notebook: whether this one changes it (a read otherwise). */
  readonly changes?:
    | boolean
    | ((positionals: readonly string[], flags: Readonly<Record<string, FlagValue>>) => boolean);
  /**
   * Command-specific flags this subcommand accepts (when set, any other flag from the group's
   * `flags` list is rejected with a usage error).
   */
  readonly flags?: readonly string[];
  /** Runs with the positionals after its name. */
  run(context: Context): Promise<void>;
}

/**
 * A command made of subcommands, `penmoss <group> <subcommand> …` (B9): every group names its
 * subcommands with the same verbs (ls, show, get, new, set, unset, add, rm, mv, rename), so one
 * that lists is `ls` and one that deletes is `rm` everywhere.
 */
export function group(
  spec: Omit<Command, 'run' | 'changes' | 'onNotebook' | 'subcommands'> & {
    readonly onNotebook?: boolean;
    /** Subcommand to run when no positional is given (`tasks` -> `ls`, `analytics` -> `status`). */
    readonly default?: string;
    readonly subcommands: readonly Subcommand[];
  },
): Command {
  const { subcommands, onNotebook, default: defaultSub, ...command } = spec;
  const names = subcommands.map((each) => each.name);
  const groupFlagNames = command.flags.map((flag) => flag.name);
  const find = (name: string | undefined) =>
    name === undefined
      ? undefined
      : subcommands.find((each) => each.name === name || each.aliases?.includes(name));
  const subChanges = (
    sub: Subcommand | undefined,
    rest: readonly string[],
    flags: Readonly<Record<string, FlagValue>>,
  ): boolean => {
    if (!sub?.changes) return false;
    return typeof sub.changes === 'function' ? sub.changes(rest, flags) : true;
  };
  const alwaysChanges = subcommands.every((each) => each.changes === true);
  return {
    ...command,
    subcommands,
    ...(onNotebook
      ? {
          onNotebook: alwaysChanges ? ('change' as const) : ('read' as const),
          ...(!alwaysChanges
            ? {
                changes: (
                  positionals: readonly string[],
                  flags: Readonly<Record<string, FlagValue>>,
                ) => {
                  const [first, ...rest] = positionals;
                  const sub = find(first ?? defaultSub);
                  return subChanges(sub, first === undefined ? positionals : rest, flags);
                },
              }
            : {}),
        }
      : {}),
    async run(context) {
      const [first] = context.positionals;
      const usedDefault = first === undefined && defaultSub !== undefined;
      const name = usedDefault ? defaultSub : first;
      if (name === undefined) throw new UsageError(`missing what to do: ${names.join(', ')}`);
      const subcommand = find(name);
      if (!subcommand) {
        throw new UsageError(`unknown ${command.name} command “${name}” (${names.join(', ')})`);
      }
      if (subcommand.flags !== undefined) {
        for (const flag of groupFlagNames) {
          if (context.flags[flag] !== undefined && !subcommand.flags.includes(flag)) {
            throw new UsageError(`--${flag} does not go with ${command.name} ${subcommand.name}`);
          }
        }
      }
      await subcommand.run(usedDefault ? context : context.after());
    },
  };
}
