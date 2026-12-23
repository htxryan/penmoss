/**
 * Unit tests for Obsidian vault import in the web app (PEN-409):
 * `vaultFromFiles`, `vaultCounts`, and `importObsidian` (first import, property
 * schema population without clobbering existing types, second idempotent import,
 * missing attachment accounting, and progress callbacks).
 */
import type { Vault } from '@penmoss/core/obsidian';
import { describe, expect, it, vi } from 'vitest';
import {
  importObsidian,
  vaultCounts,
  vaultFromFiles,
  type ImportServices,
} from '../../src/workspace/obsidian-import';
import { testNotes, testWorkspace } from './support/local-sources';
import { memoryNotes } from './support/memory-notes';

const encoder = new TextEncoder();

function fakeFile(relativePath: string, text: string, lastModified = 1_700_000_000_000): File {
  const bytes = encoder.encode(text);
  const file = new File([bytes], relativePath.split('/').at(-1) ?? 'file', { lastModified });
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

function memoryVault(name: string, files: Record<string, string | Uint8Array>): Vault {
  const map = new Map<string, Uint8Array>(
    Object.entries(files).map(([path, value]) => [
      path,
      typeof value === 'string' ? encoder.encode(value) : value,
    ]),
  );
  return {
    name,
    entries: [...map].map(([path, bytes]) => ({
      path,
      size: bytes.byteLength,
      created: 1_700_000,
    })),
    read: (path) => {
      const bytes = map.get(path);
      if (!bytes) return Promise.reject(new Error(`Missing ${path}`));
      return Promise.resolve(bytes);
    },
  };
}

describe('obsidian-import', () => {
  it('builds a Vault from webkitdirectory files and rejects empty lists', async () => {
    expect(vaultFromFiles([])).toBeNull();
    const vault = vaultFromFiles([
      fakeFile('MyVault/Notes/Hello.md', '# Hello\nWorld'),
      fakeFile('MyVault/.obsidian/types.json', '{"types":{}}'),
    ]);
    expect(vault).not.toBeNull();
    expect(vault!.name).toBe('MyVault');
    expect(vault!.entries.map((e) => e.path)).toEqual(['Notes/Hello.md', '.obsidian/types.json']);
    const bytes = await vault!.read('Notes/Hello.md');
    expect(new TextDecoder().decode(bytes)).toBe('# Hello\nWorld');
    await expect(vault!.read('missing.md')).rejects.toThrow(/No file/);
  });

  it('counts visible notes, unique note folders, bases, and other files while ignoring dotfiles', () => {
    const vault = memoryVault('Garden', {
      '.obsidian/types.json': '{"types":{"rating":"number"}}',
      '.DS_Store': '',
      'Inbox.md': 'Root note',
      'Plants/Tomatoes.md': 'Grow in sun',
      'Plants/Basil.md': 'Beside tomatoes',
      'Plants/Sub/Herbs.md': 'More herbs',
      'Tracker.base': 'views:\n  - type: table\n    name: All\n',
      'Images/photo.png': new Uint8Array([137, 80, 78, 71]),
    });
    expect(vaultCounts(vault)).toEqual({
      notes: 4,
      folders: 2,
      bases: 1,
      files: 1,
    });
  });

  it('imports notes, bases, and property types once and skips already-imported notes on re-import', async () => {
    const store = memoryNotes();
    const notes = testNotes(store);
    const workspace = testWorkspace(store);
    await notes.start();
    await workspace.start();

    // Pre-existing schema type must not be overwritten by .obsidian/types.json.
    workspace.setPropertySchemaEntry('status', { type: 'select' });

    const services: ImportServices = { notes, workspace };
    const progress = vi.fn();
    vi.spyOn(notes.attachments, 'copyIn').mockResolvedValueOnce(false);
    const vault = memoryVault('ObsVault', {
      '.obsidian/types.json': JSON.stringify({
        types: { status: 'text', rating: 'number', due: 'date' },
      }),
      'photo.png': new Uint8Array([137, 80, 78, 71]),
      'Work/Plan.md': '---\nrating: 5\n---\n# Plan\nShip it\n![[photo.png]]',
      'Board.base': 'views:\n  - type: table\n    name: Main\n',
    });

    const first = await importObsidian(
      services,
      vault,
      progress,
      () => new Date(1_760_000_000_000),
    );
    expect(first.notes).toHaveLength(1);
    expect(first.bases).toHaveLength(1);
    expect(first.missingFiles).toBe(1);
    expect(progress).toHaveBeenCalled();

    const schema = workspace.getState().snapshot.propertySchema ?? {};
    expect(schema.status?.type).toBe('select');
    expect(schema.rating?.type).toBe('number');
    expect(schema.due?.type).toBe('date');

    // Second import with one existing note and one new note imports only the new one.
    const secondVault = memoryVault('ObsVault', {
      'Work/Plan.md': '---\nrating: 5\n---\n# Plan\nShip it',
      'Work/Followup.md': '# Followup\nNext steps',
    });
    const second = await importObsidian(
      services,
      secondVault,
      undefined,
      () => new Date(1_760_000_060_000),
    );
    expect(second.notes).toHaveLength(1);
    expect(second.bases).toHaveLength(0);
    // Total notes in workspace: 2 notes + 1 base = 3.
    expect(workspace.getState().snapshot.notes).toHaveLength(3);

    // One deleted since stays in Trash: a third import does not make it again.
    await notes.deleteNote(second.notes[0]!);
    const third = await importObsidian(services, secondVault);
    expect(third.notes).toHaveLength(0);
    expect(third.plan.skipped).toBe(2);

    notes.stop();
    workspace.stop();
  });
});
