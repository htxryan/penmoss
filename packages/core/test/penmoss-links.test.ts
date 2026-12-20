import { describe, expect, it } from 'vitest';
import {
  normalizeRelayUrl,
  noteRoutePath,
  parseAnyRelayNoteUrl,
  parseDeepLinkUrl,
  penmossDeepLink,
  relayNoteUrl,
} from '../src/penmoss-links';
import { isNotebookSetting, RELAY_URL_SETTING, relayUrlOf } from '../src/settings/settings';

const ID = '01JD2Z7Q8R4T6Y8W0E2R4T6YB1';

describe('penmoss-links (PEN-351, PEN-353, PEN-354)', () => {
  it('parses penmoss:// note links with and without #fragment', () => {
    expect(parseDeepLinkUrl(`penmoss://note/${ID}`)).toEqual({
      kind: 'note',
      id: ID,
      fragment: null,
    });
    expect(parseDeepLinkUrl(`penmoss://note/${ID.toLowerCase()}#t3`)).toEqual({
      kind: 'note',
      id: ID,
      fragment: 't3',
    });
    expect(parseDeepLinkUrl('penmoss://note/k7qd-9htf2cxa#Heading%20One')).toEqual({
      kind: 'note',
      id: 'K7QD-9HTF2CXA',
      fragment: 'Heading One',
    });
    expect(parseDeepLinkUrl('penmoss://capture')).toEqual({ kind: 'capture' });
  });

  it('parses Universal / App Link HTTPS relay URLs on app.penmoss.app and mcp.penmoss.app', () => {
    expect(parseDeepLinkUrl(`https://app.penmoss.app/app/notes/${ID}#t3`)).toEqual({
      kind: 'note',
      id: ID,
      fragment: 't3',
    });
    expect(parseDeepLinkUrl(`https://mcp.penmoss.app/app/notes/${ID}`)).toEqual({
      kind: 'note',
      id: ID,
      fragment: null,
    });
    expect(parseDeepLinkUrl(`https://app.penmoss.app/notes/${ID}`)).toBeNull();
    expect(parseDeepLinkUrl(`https://other.example/app/notes/${ID}`)).toBeNull();
    expect(
      parseDeepLinkUrl(`https://other.example/app/notes/${ID}#sec`, ['https://other.example']),
    ).toEqual({ kind: 'note', id: ID, fragment: 'sec' });
  });

  it('parses any HTTPS relay /app/notes/<id> link for in-app interception', () => {
    expect(parseAnyRelayNoteUrl(`https://relay.example.workers.dev/app/notes/${ID}#t3`)).toEqual({
      id: ID,
      fragment: 't3',
      origin: 'https://relay.example.workers.dev',
    });
    expect(parseAnyRelayNoteUrl(`http://evil.example/app/notes/${ID}`)).toBeNull();
    expect(parseAnyRelayNoteUrl(`http://localhost:8787/app/notes/${ID}`)).toEqual({
      id: ID,
      fragment: null,
      origin: 'http://localhost:8787',
    });
  });

  it('normalizes relay URLs and builds note links cleanly', () => {
    expect(normalizeRelayUrl('app.penmoss.app/app/')).toBe('https://app.penmoss.app');
    expect(normalizeRelayUrl('https://mcp.penmoss.app/')).toBe('https://mcp.penmoss.app');
    expect(normalizeRelayUrl('http://localhost:8787/app')).toBe('http://localhost:8787');
    expect(normalizeRelayUrl('http://example.com')).toBeNull();
    expect(normalizeRelayUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeRelayUrl('')).toBeNull();

    expect(relayNoteUrl('https://app.penmoss.app/', ID, 't3')).toBe(
      `https://app.penmoss.app/app/notes/${ID}#t3`,
    );
    expect(penmossDeepLink(ID, 't3')).toBe(`penmoss://note/${ID}#t3`);
    expect(noteRoutePath(ID, 't3')).toBe(`/notes/${ID}#t3`);

    expect(isNotebookSetting(RELAY_URL_SETTING)).toBe(true);
    expect(relayUrlOf({ [RELAY_URL_SETTING]: 'https://app.penmoss.app/' })).toBe(
      'https://app.penmoss.app',
    );
  });
});
