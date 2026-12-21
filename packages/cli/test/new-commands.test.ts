import { toBase64 } from '@penmoss/core/base64';
import { ulid } from '@penmoss/core/ids';
import { LocalError, refusalHints } from '@penmoss/git-notebook/local';
import { describe, expect, it } from 'vitest';
import type { Io } from '../src/io';
import { run } from '../src/main';
import { memoryNotebook, memoryNotebooks, type MemoryNotebook } from './support/memory-notebooks';

interface RunExtras {
  readonly files?: Map<string, Uint8Array>;
  readonly writable?: boolean;
}

async function penmoss(nb: MemoryNotebook, argv: string[], extras: RunExtras = {}) {
  let stdout = '';
  let stderr = '';
  const files = extras.files ?? new Map<string, Uint8Array>();
  const backing = memoryNotebooks([nb]);
  const io: Io = {
    env: {},
    stdin: { isTTY: false, read: () => Promise.resolve('') },
    stdout: { isTTY: false, write: (text) => void (stdout += text) },
    stderr: { write: (text) => void (stderr += text) },
    openUrl: () => Promise.resolve(true),
    ...(extras.writable !== false
      ? {
          writeFile: (path: string, bytes: Uint8Array) => {
            files.set(path, new Uint8Array(bytes));
            return Promise.resolve();
          },
        }
      : {}),
    notebooks: backing.notebooks,
  };
  const code = await run(argv, io);
  return { code, stdout, stderr, files, opened: backing.opened };
}

describe('CLI parity commands and shared refusal hints (PEN-405)', () => {
  it('backlinks lists linked notes with headings, unlinked mentions, and empty state', async () => {
    const nb = await memoryNotebook('notes');
    const target = nb.notebook.create({ title: 'Garden plan', markdown: 'Tomatoes and herbs.' });

    const empty = await penmoss(nb, ['backlinks', target.reply.id]);
    expect(empty.code, empty.stderr).toBe(0);
    expect(empty.opened[0]?.syncs).toBe(1);
    expect(empty.stdout).toContain('No notes link to or mention “Garden plan”.');

    const linker = nb.notebook.create({
      title: 'Spring tasks',
      markdown: 'See [[Garden plan#Planting]] for layout.',
    });
    const mentioner = nb.notebook.create({
      title: 'Shopping list',
      markdown: 'Pick up soil for the Garden plan this weekend.',
    });

    const human = await penmoss(nb, ['backlinks', 'Garden plan']);
    expect(human.code, human.stderr).toBe(0);
    expect(human.stdout).toContain('Linked (1):');
    expect(human.stdout).toContain('Spring tasks › Planting');
    expect(human.stdout).toContain('Unlinked mentions (1):');
    expect(human.stdout).toContain('Shopping list');

    const json = await penmoss(nb, ['backlinks', target.reply.id, '--json']);
    expect(json.code, json.stderr).toBe(0);
    const parsed = JSON.parse(json.stdout) as {
      id: string;
      linked: Array<{ id: string; heading: string | null }>;
      unlinked: Array<{ id: string }>;
    };
    expect(parsed.id).toBe(target.reply.id);
    expect(parsed.linked).toMatchObject([{ id: linker.reply.id, heading: 'Planting' }]);
    expect(parsed.unlinked).toMatchObject([{ id: mentioner.reply.id }]);
  });

  it('cp copies notes to folders or top level, honours --no-tags, and supports --duplicate', async () => {
    const nb = await memoryNotebook('notes');
    const archive = nb.notebook.createFolder({
      id: ulid(),
      name: 'Archive',
      parentId: null,
    });
    const orig = nb.notebook.create({
      title: 'Garden plan',
      markdown: 'Plant tomatoes.',
      tags: ['garden', 'spring'],
    });

    const copied = await penmoss(nb, ['cp', orig.reply.id, 'Archive', '--json']);
    expect(copied.code, copied.stderr).toBe(0);
    expect(copied.opened[0]?.syncs).toBe(2);
    const copyJson = JSON.parse(copied.stdout) as { id: string; folderId: string };
    expect(copyJson.folderId).toBe(archive.folder.id);
    expect(nb.notebook.content(copyJson.id).tags).toEqual(['garden', 'spring']);

    const noTags = await penmoss(nb, ['cp', orig.reply.id, '--no-tags', '--json']);
    expect(noTags.code, noTags.stderr).toBe(0);
    const noTagsJson = JSON.parse(noTags.stdout) as { id: string; folderId: string | null };
    expect(noTagsJson.folderId).toBeNull();
    expect(nb.notebook.content(noTagsJson.id).tags).toEqual([]);

    const dup = await penmoss(nb, ['cp', orig.reply.id, '--duplicate']);
    expect(dup.code, dup.stderr).toBe(0);
    expect(dup.stdout).toContain('Duplicated');
    expect(dup.stdout).toContain('“Garden plan (copy)”');

    expect((await penmoss(nb, ['cp', orig.reply.id, 'Archive', '--duplicate'])).code).toBe(2);
    expect((await penmoss(nb, ['cp', orig.reply.id, '--duplicate', '--no-tags'])).code).toBe(2);
  });

  it('folder cp copies a folder subtree with or without tags and refuses copying /', async () => {
    const nb = await memoryNotebook('notes');
    const src = nb.notebook.createFolder({
      id: ulid(),
      name: 'Projects',
      parentId: null,
    });
    const sub = nb.notebook.createFolder({
      id: ulid(),
      name: 'Garden',
      parentId: src.folder.id,
    });
    const dest = nb.notebook.createFolder({
      id: ulid(),
      name: 'Backup',
      parentId: null,
    });
    nb.notebook.create({
      title: 'Seeds',
      markdown: 'Basil',
      folderId: sub.folder.id,
      tags: ['garden'],
    });

    const copied = await penmoss(nb, ['folder', 'cp', 'Projects', 'Backup', '--no-tags', '--json']);
    expect(copied.code, copied.stderr).toBe(0);
    expect(copied.opened[0]?.syncs).toBe(2);
    const parsed = JSON.parse(copied.stdout) as {
      id: string;
      folderId: string;
      notes: number;
      folders: number;
    };
    expect(parsed.folderId).toBe(dest.folder.id);
    expect(parsed.notes).toBe(1);
    expect(parsed.folders).toBe(2);

    const toRoot = await penmoss(nb, ['folder', 'cp', 'Projects']);
    expect(toRoot.code, toRoot.stderr).toBe(0);
    expect(toRoot.stdout).toContain('Copied Projects to the top level');

    expect((await penmoss(nb, ['folder', 'cp', '/'])).code).toBe(2);
  });

  it('tag describe shows tags and descriptions, and tag delete removes tags across notes', async () => {
    const nb = await memoryNotebook('notes');
    const empty = await penmoss(nb, ['tag', 'describe']);
    expect(empty.code, empty.stderr).toBe(0);
    expect(empty.opened[0]?.syncs).toBe(1);
    expect(empty.stdout).toContain('No tags yet.');

    const n1 = nb.notebook.create({
      title: 'Note A',
      markdown: 'A',
      tags: ['projects/garden', 'someday'],
    });
    nb.notebook.create({ title: 'Note B', markdown: 'B', tags: ['projects'] });
    nb.engine.replica.workspace.get('tagDescriptions').setAttr('projects', 'Active projects');

    const described = await penmoss(nb, ['tag', 'describe', 'projects']);
    expect(described.code, described.stderr).toBe(0);
    expect(described.stdout).toContain('#projects');
    expect(described.stdout).toContain('Active projects');
    expect(described.stdout).toContain('#projects/garden');
    expect(described.stdout).not.toContain('#someday');

    const missing = await penmoss(nb, ['tag', 'describe', 'nonexistent']);
    expect(missing.code, missing.stderr).toBe(0);
    expect(missing.stdout).toContain('#nonexistent  0 notes');

    const deleted = await penmoss(nb, ['tag', 'delete', 'projects', '--json']);
    expect(deleted.code, deleted.stderr).toBe(0);
    expect(deleted.opened[0]?.syncs).toBe(2);
    expect(JSON.parse(deleted.stdout)).toMatchObject({ tag: 'projects' });
    expect(nb.notebook.content(n1.reply.id).tags).toEqual(['someday']);
  });

  it('attachment get prints text, encodes binary metadata/base64, saves with --output, and gives CLI refusal hints', async () => {
    const nb = await memoryNotebook('notes');
    const note = nb.notebook.create({ title: 'Files', markdown: 'Attached files:' });

    const csvBytes = new TextEncoder().encode('name,count\ntomato,4\n');
    const csv = await nb.notebook.attach({
      id: note.reply.id,
      name: 'seeds.csv',
      data: toBase64(csvBytes),
    });
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const png = await nb.notebook.attach({
      id: note.reply.id,
      name: 'sketch.png',
      data: toBase64(pngBytes),
    });

    // Text attachment prints directly to stdout and includes `text` in --json.
    const textHuman = await penmoss(nb, ['attachment', 'get', note.reply.id, csv.path]);
    expect(textHuman.code, textHuman.stderr).toBe(0);
    expect(textHuman.opened[0]?.syncs).toBe(1);
    expect(textHuman.stdout).toBe('name,count\ntomato,4\n');

    const textJson = await penmoss(nb, ['attachment', 'get', note.reply.id, csv.path, '--json']);
    expect(textJson.code, textJson.stderr).toBe(0);
    expect(JSON.parse(textJson.stdout)).toMatchObject({
      path: csv.path,
      text: 'name,count\ntomato,4\n',
    });

    // Binary attachment prints metadata (and base64 in --json).
    const binHuman = await penmoss(nb, ['attachment', 'get', note.reply.id, png.path]);
    expect(binHuman.code, binHuman.stderr).toBe(0);
    expect(binHuman.stdout).toContain(png.path);
    expect(binHuman.stdout).toContain('--output <file>');

    const binJson = await penmoss(nb, ['attachment', 'get', note.reply.id, png.path, '--json']);
    expect(binJson.code, binJson.stderr).toBe(0);
    expect(JSON.parse(binJson.stdout)).toMatchObject({
      path: png.path,
      contentType: 'image/png',
      base64: Buffer.from(pngBytes).toString('base64'),
    });

    // --output writes raw bytes through io.writeFile.
    const files = new Map<string, Uint8Array>();
    const saved = await penmoss(
      nb,
      ['attachment', 'get', note.reply.id, png.path, '--output', 'out.png'],
      { files },
    );
    expect(saved.code, saved.stderr).toBe(0);
    expect(saved.stdout).toContain('to out.png.');
    expect(files.get('out.png')).toEqual(pngBytes);

    // Without io.writeFile, --output fails cleanly.
    const noWrite = await penmoss(
      nb,
      ['attachment', 'get', note.reply.id, png.path, '--output', 'out.png'],
      { writable: false },
    );
    expect(noWrite.code).toBe(1);

    // Refusal `not_in_note` includes CLI advice naming `penmoss cat`, not `read_note`.
    const unlinked = await penmoss(nb, [
      'attachment',
      'get',
      note.reply.id,
      `attachments/${'a'.repeat(64)}.png`,
    ]);
    expect(unlinked.code).toBe(4);
    expect(unlinked.stderr).toContain('penmoss cat');
    expect(unlinked.stderr).not.toContain('read_note');
  });

  it('surfaces shared CLI refusal hints without leaking MCP tool names', async () => {
    const nb = await memoryNotebook('notes');
    const note = nb.notebook.create({ title: 'Trashed', markdown: 'Old' });
    nb.notebook.trash(note.reply.id);

    const trashedEdit = await penmoss(nb, ['append', note.reply.id, '--text', 'more']);
    expect(trashedEdit.code).toBe(5);
    expect(trashedEdit.stderr).toContain('penmoss restore');
    expect(trashedEdit.stderr).not.toContain('restore_note');

    // Every CLI refusal hint avoids MCP snake_case tool names.
    const codes = [
      'not_found',
      'base_required',
      'base_unknown',
      'in_trash',
      'folder_not_found',
      'text_not_found',
      'text_ambiguous',
      'folder_changed',
      'folder_moved',
      'setting_changed',
      'invalid_setting',
      'version_not_found',
      'not_in_note',
      'tag_exists',
      'is_base',
      'is_item',
      'wrong_kind',
      'file_not_found',
      'not_a_base',
      'view_not_found',
      'invalid_change',
      'invalid_base',
      'no_views',
      'semantic_unavailable',
      'ambiguous_key',
      'no_key_counter',
    ];
    for (const code of codes) {
      const hints = refusalHints(new LocalError(400, code, 'msg'), 'cli');
      expect(hints.length, `CLI hint for ${code}`).toBeGreaterThan(0);
      expect(hints.join(' '), `CLI hint for ${code} should not name MCP tools`).not.toMatch(
        /\b(?:read_note|restore_note|list_folder|get_settings|get_history|rename_tag|read_base|update_base|list_bases|list_key_conflicts|set_note_key|set_folder_keys|search_notes)\b/,
      );
    }
  });
});
