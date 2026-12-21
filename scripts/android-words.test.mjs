import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { checkAndroidWords, findMissingWords } from './android-words.mjs';

const ROOT = join(import.meta.dirname, '..');

describe('android-words wording parity check', () => {
  it('passes for every shared Mac and Android phrase in the repository', () => {
    assert.deepEqual(checkAndroidWords(ROOT), []);
  });

  it('matches web and Kotlin interpolation forms for `{}` placeholders', () => {
    const groups = { Sample: ['Deleted {} from {}.', 'Change “{}” to {}?'] };
    const web =
      'const a = `Deleted ${name} from ${count}.`; const b = <>Change “{name}” to {next}?</>;';
    const android =
      'val a = "Deleted $name from ${count.format()}." ; val b = "Change “$name” to $next?"';
    assert.deepEqual(findMissingWords(web, android, groups), []);
  });

  it('reports missing phrases on either side', () => {
    const groups = { Sample: ['Keep Mine', 'Only Web'] };
    const missing = findMissingWords('Keep Mine Only Web', 'Keep Mine', groups);
    assert.deepEqual(missing, ['Sample (Android): Only Web']);
  });
});
