/**
 * A copy of the relay's template fetches the app its index.js names (PEN-200, A1710): the id of
 * the app's files, and the app unpacked from the archive GitHub serves for the tag `app-<id>`,
 * made here as GitHub makes it (`git archive`), long paths and all.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appId, unpack, wantedId } from '../scripts/fetch-app.mjs';

const made: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'fetch-app-'));
  made.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const write = (root: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};

const LONG = `app/assets/${'chunk-'.repeat(30)}x.js`;
const APP = {
  'app/index.html': '<!doctype html>',
  'app/assets/main-abc.js': 'console.log(1)',
  [LONG]: 'long',
};

describe('the template’s app', () => {
  it('has an id of its files alone, not its dotfiles', () => {
    const a = temp();
    const b = temp();
    write(a, APP);
    write(b, { ...APP, '.gitignore': '*' });
    expect(appId(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(appId(b)).toBe(appId(a));
    write(b, { 'app/index.html': '<!doctype html><p>' });
    expect(appId(b)).not.toBe(appId(a));
  });

  it('is unpacked from GitHub’s archive of the template, and checks out', () => {
    const repo = temp();
    write(repo, { 'index.js': 'x', 'README.md': '#', ...prefixed(APP) });
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@t',
        },
      });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'template');
    const archive = git('archive', '--format=tar.gz', '--prefix=penmoss-relay-0123abc/', 'HEAD');
    const into = join(temp(), 'app-dist');
    write(into, { 'app/old.js': 'old' });
    unpack(archive, into);
    expect(readFileSync(join(into, LONG), 'utf8')).toBe('long');
    expect(() => readFileSync(join(into, 'app/old.js'))).toThrow();
    const want = temp();
    write(want, APP);
    expect(appId(into)).toBe(appId(want));
  });

  it('is named by index.js', () => {
    const dir = temp();
    const id = 'ab'.repeat(32);
    write(dir, { 'index.js': `var PENMOSS_APP = "penmoss-app:${id}";` });
    expect(wantedId(join(dir, 'index.js'))).toBe(id);
    write(dir, { 'index.js': 'var nothing;' });
    expect(wantedId(join(dir, 'index.js'))).toBeNull();
  });
});

function prefixed(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, text]) => [`app-dist/${path}`, text]),
  );
}
