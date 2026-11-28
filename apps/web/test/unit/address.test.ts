/** The app's paths under a relay's `/app/` base, and at the root (PEN-200). */
import { describe, expect, it } from 'vitest';
import { addressOf, addressUnder, appPath, pathUnder } from '../../src/address';

describe('the address under a base', () => {
  it('takes the base off and puts it back', () => {
    expect(pathUnder('/app', '/app/')).toBe('/');
    expect(pathUnder('/app', '/app')).toBe('/');
    expect(pathUnder('/app', '/app/notes/01J')).toBe('/notes/01J');
    expect(pathUnder('/app', '/application')).toBe('/application');
    expect(addressUnder('/app', '/notes/01J?heading=a')).toBe('/app/notes/01J?heading=a');
    expect(addressUnder('/app', 'https://penmoss.app/')).toBe('https://penmoss.app/');
    for (const path of ['/', '/trash', '/settings/git-notebooks/x']) {
      expect(pathUnder('/app', addressUnder('/app', path))).toBe(path);
    }
  });

  it('is the address itself at the root, as in the Mac app', () => {
    expect(appPath('/notes/01J')).toBe('/notes/01J');
    expect(addressOf('/notes/01J')).toBe('/notes/01J');
  });
});
