import { tabIntentOf, type TabIntent } from './tab-intent';
import { kindIcon, openFrames, usePluginRegistry } from '../plugins';
import { Icon } from '@penmoss/ui/icons';
import { DialogClose, ModalOverlay, PickerField, PickerListbox, usePickerList } from '../shell';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { displayTitle, KeyChip, type NoteListEntry } from '../notes';
import type { CommandDefinition } from './definitions';
import { aliasesOf } from '@penmoss/core/aliases';
import {
  BestOf,
  fuzzyMatch,
  FuzzyMatcher,
  highlightRuns,
  type FuzzyMatch,
} from '@penmoss/core/fuzzy';
import { useCommands, useCommandsVersion } from './hooks';
import { Kbd } from './Kbd';
import { recordCommand, useTrackedDialog } from '../analytics';
import { openedNotes, recentNotes } from '../sidebar';

/**
 * The palette (⌘K), Quick Open (⌘P), New Tab's picker (⌘T, A1594): notes, New Note first; or
 * Choose Homepage (PEN-372), Quick Open's list for Settings → Note → On Launch.
 */
export type PaletteMode = 'all' | 'notes' | 'newTab' | 'homepage';

const NAMES: Record<
  PaletteMode,
  {
    readonly label: string;
    readonly testId: string;
    readonly dialog: string;
    readonly placeholder: string;
    readonly close: string;
  }
> = {
  all: {
    label: 'Command Palette',
    testId: 'palette',
    dialog: 'palette',
    placeholder: 'Type a command or a note…',
    close: 'Close Command Palette',
  },
  notes: {
    label: 'Quick Open',
    testId: 'quick-open',
    dialog: 'quickOpen',
    placeholder: 'Open a note by title…',
    close: 'Close Quick Open',
  },
  newTab: {
    label: 'New Tab',
    testId: 'new-tab-picker',
    dialog: 'newTab',
    placeholder: 'Open a note in a new tab…',
    close: 'Cancel New Tab',
  },
  homepage: {
    label: 'Choose Homepage',
    testId: 'homepage-picker',
    dialog: 'homepage',
    placeholder: 'Choose a note by title…',
    close: 'Cancel Choose Homepage',
  },
};

type Item =
  | {
      readonly kind: 'command';
      readonly key: string;
      readonly command: CommandDefinition;
      readonly match: FuzzyMatch;
      readonly group: string;
    }
  | {
      /** A plugin's command (PEN-296 T3), while one of its frames is open where it applies. */
      readonly kind: 'plugin';
      readonly key: string;
      readonly pluginId: string;
      readonly commandId: string;
      readonly title: string;
      readonly pluginName: string;
      /** The kinds it was asked for (its `when`), or null for any of the plugin's. */
      readonly kinds: ReadonlySet<string> | null;
      readonly match: FuzzyMatch;
      readonly group: string;
    }
  | {
      readonly kind: 'note';
      readonly key: string;
      readonly note: NoteListEntry;
      /** The alias it matched by (PEN-365), shown with the title beside it. */
      readonly alias?: string;
      readonly match: FuzzyMatch;
      readonly group: string;
    };

const MAX_RESULTS = 40;
/** Titles, keys and aliases as they are matched, kept from one opening to the next. */
const matcher = new FuzzyMatcher();
const RECENT_IN_PALETTE = 5;

export interface PaletteProps {
  readonly mode: PaletteMode;
  /** The notes to choose from, in any order: they are listed most recently used first. */
  readonly list: readonly NoteListEntry[];
  /** The note on screen: no use offering it before anything is typed. */
  readonly currentId?: string | null;
  readonly onRunCommand: (id: string) => void;
  /** `where`: a new tab, behind (⌘↩) or in front (⇧⌘↩), PEN-140; else this one. */
  readonly onOpenNote: (id: string, where?: TabIntent) => void;
  readonly onClose: () => void;
}

/**
 * The command palette (⌘K) and quick open (⌘P), T20: one fuzzy search over
 * the commands that can run now and the notes (or notes only). A WAI-ARIA
 * combobox: the input keeps focus, ↑/↓ move the active option
 * (`aria-activedescendant`), Enter runs it, Esc closes.
 */
export function Palette({
  mode,
  list,
  currentId = null,
  onRunCommand,
  onOpenNote,
  onClose,
}: PaletteProps) {
  const notes = useMemo(() => recentNotes(list, openedNotes.read(), null, list.length), [list]);
  const registry = usePluginRegistry();
  const commands = useCommands();
  const version = useCommandsVersion();
  const framesVersion = useSyncExternalStore(
    (listener) => openFrames.subscribe(listener),
    () => openFrames.version(),
    () => openFrames.version(),
  );
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const names = NAMES[mode];
  const tracked = useTrackedDialog(names.dialog);

  const items = useMemo((): Item[] => {
    void version;
    void framesVersion;
    const runnable =
      mode === 'all'
        ? [...commands.definitions.values()].filter(
            (command) => !command.hidden && commands.available(command.id),
          )
        : mode === 'newTab'
          ? [commands.definitions.get('note.new')].filter(
              (command): command is CommandDefinition =>
                command !== undefined && commands.available(command.id),
            )
          : [];
    // Plugins' commands, while a frame of theirs is open on an item they apply to.
    const pluginCommands: {
      pluginId: string;
      commandId: string;
      title: string;
      pluginName: string;
      kinds: ReadonlySet<string> | null;
    }[] =
      mode === 'all'
        ? registry.on().flatMap((plugin) => {
            const kinds = openFrames.kinds(plugin.id);
            if (kinds.size === 0) return [];
            return plugin.manifest.commands.flatMap((command) => {
              const wanted = command.when ? `${plugin.id}/${command.when.slice(5)}` : null;
              if (wanted && !kinds.has(wanted)) return [];
              return [
                {
                  pluginId: plugin.id,
                  commandId: command.id,
                  title: command.title,
                  pluginName: plugin.manifest.name,
                  kinds: wanted ? new Set([wanted]) : null,
                },
              ];
            });
          })
        : [];
    const q = query.trim();
    if (!q) {
      const others = notes.length > 1 ? notes.filter((note) => note.id !== currentId) : notes;
      const recent = others.slice(0, mode === 'all' ? RECENT_IN_PALETTE : MAX_RESULTS);
      const noteItems = recent.map((note): Item => ({
        kind: 'note',
        key: `note:${note.id}`,
        note,
        match: { score: 0, indices: [] },
        group: 'Recent notes',
      }));
      const commandItems = runnable.map((command): Item => ({
        kind: 'command',
        key: `command:${command.id}`,
        command,
        match: { score: 0, indices: [] },
        group: command.area,
      }));
      const pluginItems = pluginCommands.map((command): Item => ({
        kind: 'plugin',
        key: `plugin:${command.pluginId}/${command.commandId}`,
        ...command,
        match: { score: 0, indices: [] },
        group: command.pluginName,
      }));
      // New Tab's picker leads with New Note.
      return mode === 'newTab'
        ? [...commandItems, ...noteItems]
        : [...noteItems, ...pluginItems, ...commandItems];
    }
    // Scored first, and only the rows shown are made: a big notebook has 50,000 notes to score
    // at each keystroke.
    const found = new BestOf<() => Item>(MAX_RESULTS);
    for (const command of runnable) {
      const match = fuzzyMatch(q, command.title, { scattered: false });
      if (match) {
        found.add(
          () => ({
            kind: 'command',
            key: `command:${command.id}`,
            command,
            match,
            group: 'Commands',
          }),
          match.score,
        );
      }
    }
    for (const command of pluginCommands) {
      const match = fuzzyMatch(q, command.title, { scattered: false });
      if (match) {
        found.add(
          () => ({
            kind: 'plugin',
            key: `plugin:${command.pluginId}/${command.commandId}`,
            ...command,
            match,
            group: 'Commands',
          }),
          match.score,
        );
      }
    }
    for (const note of notes) {
      const title = matcher.score(q, displayTitle(note.title));
      const key = note.key ? matcher.score(q, note.key) : null;
      const score = key !== null && (title === null || key >= title) ? key + 50 : title;
      // A note's other names (PEN-365): the best alias, when it beats the title.
      let alias: { name: string; score: number } | null = null;
      for (const name of aliasesOf(note.properties)) {
        const each = matcher.score(q, name);
        if (each !== null && (!alias || each > alias.score)) alias = { name, score: each };
      }
      const named = alias && (score === null || alias.score > score) ? alias : null;
      const best = named?.score ?? score;
      if (best === null) continue;
      found.add(() => {
        const match = fuzzyMatch(q, named?.name ?? displayTitle(note.title), { scattered: false });
        return {
          kind: 'note',
          key: `note:${note.id}`,
          note,
          ...(named ? { alias: named.name } : {}),
          match: { score: best, indices: match?.indices ?? [] },
          group: 'Notes',
        };
      }, best);
    }
    return found.take().map((item) => item());
  }, [commands, version, framesVersion, registry, mode, notes, currentId, query]);

  const choose = (item: Item | undefined, where?: TabIntent) => {
    if (!item) return;
    tracked.done();
    if (item.kind === 'command') onRunCommand(item.command.id);
    else if (item.kind === 'plugin') {
      onClose();
      // Counted as plugin.command, never by its own id (P9).
      const ran = openFrames.run(item.pluginId, item.commandId, item.kinds);
      recordCommand({ id: 'plugin.command', source: 'palette', ran });
    } else if (where && mode !== 'homepage') onOpenNote(item.note.id, where);
    // New Tab's picker opens a new tab in front unless ⌘↩ asks for one behind (A1594).
    else if (mode === 'newTab') onOpenNote(item.note.id, 'foreground');
    else onOpenNote(item.note.id);
  };
  const picker = usePickerList({
    items,
    active,
    setActive,
    onChoose: (index, event) => choose(items[index], tabIntentOf(event)),
    onClose,
  });

  const label = names.label;
  let lastGroup: string | null = null;
  return (
    <ModalOverlay testId={names.testId} className="palette" label={label} onClose={onClose}>
      <div className="dlg-search">
        <PickerField
          picker={picker}
          dialog={names.dialog}
          aria-label={label}
          placeholder={names.placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
        />
        <DialogClose label={names.close} onClose={onClose} />
      </div>
      <PickerListbox picker={picker} label={`${label} results`}>
        {items.length === 0 ? (
          <p className="dlg-empty" role="status">
            {query.trim() === '' ? 'No notes yet.' : `No matches for “${query}”`}
          </p>
        ) : (
          items.map((item, index) => {
            const header =
              item.group !== lastGroup ? (
                <div className="grp-h" role="presentation" key={`group:${item.group}:${index}`}>
                  {item.group}
                </div>
              ) : null;
            lastGroup = item.group;
            const title =
              item.kind === 'command'
                ? item.command.title
                : item.kind === 'plugin'
                  ? item.title
                  : (item.alias ?? displayTitle(item.note.title));
            return [
              header,
              <div
                key={item.key}
                {...picker.optionProps(index)}
                className="opt"
                data-kind={item.kind}
                // A command is counted by its run (source: palette); a note opened, by this id.
                data-command={
                  item.kind === 'command'
                    ? item.command.id.startsWith('plugin.')
                      ? 'plugin.command'
                      : item.command.id
                    : item.kind === 'plugin'
                      ? 'plugin.command'
                      : undefined
                }
                data-event={item.kind === 'note' ? 'palette.note' : undefined}
                onClick={(event) => choose(item, tabIntentOf(event))}
              >
                <span className="oic" aria-hidden="true">
                  <Icon
                    name={
                      item.kind === 'note'
                        ? kindIcon(item.note.kind, registry)
                        : item.kind === 'plugin'
                          ? 'plugin'
                          : 'command'
                    }
                    size={14}
                  />
                </span>
                <span className="ot">
                  {item.kind === 'note' && item.note.key ? <KeyChip text={item.note.key} /> : null}
                  {highlightRuns(title, item.match.indices).map((run, i) =>
                    run.match ? <b key={i}>{run.text}</b> : <span key={i}>{run.text}</span>,
                  )}
                  {item.kind === 'note' && item.alias ? (
                    <span className="p" data-user-text="">
                      {displayTitle(item.note.title)}
                    </span>
                  ) : item.kind === 'command' && query.trim() ? (
                    <span className="p">{item.command.area}</span>
                  ) : item.kind === 'plugin' && query.trim() ? (
                    <span className="p" data-user-text="">
                      {item.pluginName}
                    </span>
                  ) : null}
                </span>
                <span className="os">
                  {item.kind === 'command' ? (
                    <Kbd combo={commands.keysOf(item.command.id)[0]} />
                  ) : item.kind === 'plugin' ? null : (
                    'Note'
                  )}
                </span>
              </div>,
            ];
          })
        )}
      </PickerListbox>
      <div className="dlg-foot" aria-hidden="true">
        <span className="keys">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
        </span>
        Navigate
        <span className="keys">
          <kbd>↵</kbd>
        </span>
        {mode === 'all' ? 'Run' : mode === 'homepage' ? 'Choose' : 'Open'}
        <span className="grow" />
        <span className="keys">
          <kbd>Esc</kbd>
        </span>
        Close
      </div>
    </ModalOverlay>
  );
}
