/**
 * Migrate Folder Keys' cases (A1979), one table for its three owners: the planner itself, the web's
 * `Notes` and git-notebook's `ops` (the CLI, MCP and Android). Each runs every case on what it
 * really holds, so the Mac and the CLI give the same keys for the same folder.
 */
export interface KeyMigrationCase {
  readonly name: string;
  /** Parents before children; the counter is set once the notes are made. */
  readonly folders: readonly {
    readonly name: string;
    readonly parent?: string;
    readonly keys?: { readonly prefix: string; readonly floor: number; readonly inherit: boolean };
  }[];
  readonly notes: readonly {
    readonly title: string;
    readonly folder: string;
    readonly key?: string;
    readonly base?: boolean;
    readonly trashed?: boolean;
  }[];
  /** The folder migrated, and the prefix asked for (none: worked out). */
  readonly migrate: { readonly folder: string; readonly prefix?: string };
  readonly expected: {
    readonly prefix: string | null;
    readonly floor: number;
    readonly nextNumber: number;
    /** Each note migrated, in order: its title before, its key, its title after. */
    readonly items: readonly (readonly [title: string, key: string, newTitle: string])[];
  };
}

export const KEY_MIGRATION_CASES: readonly KeyMigrationCase[] = [
  {
    name: 'takes the prefix asked for over the folder’s own counter',
    folders: [{ name: 'Bugs', keys: { prefix: 'PEN', floor: 5, inherit: true } }],
    notes: [
      { title: 'PEN-10: One', folder: 'Bugs' },
      { title: 'BUG-3: Two', folder: 'Bugs' },
      { title: 'BUG-1: Three', folder: 'Bugs' },
    ],
    migrate: { folder: 'Bugs', prefix: ' bug ' },
    expected: {
      prefix: 'BUG',
      floor: 3,
      nextNumber: 4,
      items: [
        ['BUG-1: Three', 'BUG-1', 'Three'],
        ['BUG-3: Two', 'BUG-3', 'Two'],
      ],
    },
  },
  {
    name: 'uses the counter inherited from a folder above',
    folders: [
      { name: 'Work', keys: { prefix: 'PEN', floor: 20, inherit: true } },
      { name: 'Later', parent: 'Work' },
    ],
    notes: [
      { title: 'PEN-25: Newer', folder: 'Later' },
      { title: 'BUG-1: Left alone', folder: 'Later' },
      { title: 'BUG-2: Left alone', folder: 'Later' },
    ],
    migrate: { folder: 'Later' },
    expected: {
      prefix: 'PEN',
      floor: 25,
      nextNumber: 26,
      items: [['PEN-25: Newer', 'PEN-25', 'Newer']],
    },
  },
  {
    name: 'without a counter, takes the commonest prefix, the first by letters on a tie',
    folders: [{ name: 'Mixed' }],
    notes: [
      { title: 'BETA-1: First', folder: 'Mixed' },
      { title: 'BETA-3: Third', folder: 'Mixed' },
      { title: 'ALPHA-4: Fourth', folder: 'Mixed' },
      { title: 'ALPHA-2: Second', folder: 'Mixed' },
    ],
    migrate: { folder: 'Mixed' },
    expected: {
      prefix: 'ALPHA',
      floor: 4,
      nextNumber: 5,
      items: [
        ['ALPHA-2: Second', 'ALPHA-2', 'Second'],
        ['ALPHA-4: Fourth', 'ALPHA-4', 'Fourth'],
      ],
    },
  },
  {
    name: 'leaves bases, notes in Trash and notes with a key, and counts past every key in use',
    folders: [
      { name: 'Root', keys: { prefix: 'PEN', floor: 5, inherit: true } },
      { name: 'Child', parent: 'Root' },
    ],
    notes: [
      { title: 'PEN-10: Real note', folder: 'Child' },
      { title: 'PEN-11: Board', folder: 'Child', base: true },
      { title: 'PEN-12: Thrown away', folder: 'Child', trashed: true },
      { title: 'PEN-13: Keyed', folder: 'Child', key: 'PEN-30' },
      { title: 'Old', folder: 'Root', key: 'PEN-40', trashed: true },
    ],
    migrate: { folder: 'Child' },
    expected: {
      prefix: 'PEN',
      floor: 40,
      nextNumber: 41,
      items: [['PEN-10: Real note', 'PEN-10', 'Real note']],
    },
  },
  {
    name: 'finds nothing in a folder of plain titles',
    folders: [{ name: 'Plain', keys: { prefix: 'PEN', floor: 10, inherit: true } }],
    notes: [{ title: 'Garden', folder: 'Plain' }],
    migrate: { folder: 'Plain' },
    expected: { prefix: 'PEN', floor: 10, nextNumber: 11, items: [] },
  },
];
