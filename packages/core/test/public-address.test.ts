/** Public addresses for web clips (PEN-213): Android's `RemotePictures` cases, in core. */
import { describe, expect, it } from 'vitest';
import { clipUrl, hostKind, isPublicAddress } from '../src/import/public-address';

describe('isPublicAddress', () => {
  it('takes public addresses', () => {
    for (const address of [
      '93.184.216.34',
      '2606:2800:220:1:248:1893:25c8:1946',
      '::ffff:93.184.216.34',
    ]) {
      expect(isPublicAddress(address), address).toBe(true);
    }
  });

  it('refuses this computer, the home network and reserved ranges', () => {
    for (const address of [
      '0.0.0.0',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.0.1',
      '169.254.169.254',
      '100.100.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '198.18.0.1',
      '192.0.0.8',
      '::',
      '::1',
      'fc00::1',
      'fd00::1',
      'fe80::1',
      'ff02::1',
      '::ffff:10.0.0.1',
      '::ffff:7f00:1',
      '::127.0.0.1',
      '64:ff9b::a00:1',
      '64:ff9b:1::a00:1',
      '2002:c0a8:101::1',
      '2001:db8::1',
      'not an address',
      '1.2.3',
      '1:2:3:4:5:6:7:8:9',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });
});

describe('hostKind', () => {
  it('tells names from addresses, and refuses other numeric forms', () => {
    expect(hostKind('example.com').kind).toBe('name');
    expect(hostKind('1password.example').kind).toBe('name');
    expect(hostKind('0x7f.example').kind).toBe('name');
    expect(hostKind('8.8.8.8').kind).toBe('address');
    expect(hostKind('[2606:4700::1111]').kind).toBe('address');
    for (const host of ['10.1', '0x7f.1', '0177.0.0.1', '127.0.0.01', '3232235777']) {
      expect(hostKind(host).kind, host).toBe('refused');
    }
  });
});

describe('clipUrl', () => {
  it('takes http and https links to names and public addresses', () => {
    for (const address of [
      'https://example.com/a',
      'http://example.com/a',
      'https://8.8.8.8/a',
      'https://[2606:4700::1111]/a',
      'https://1password.example/a',
    ]) {
      expect(clipUrl(address)?.href, address).toBe(new URL(address).href);
    }
  });

  it('refuses everything else, however the host is written', () => {
    for (const address of [
      'ftp://example.com/a',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'not a url',
      'https://user:pass@example.com/a',
      `https://example.com/${'a'.repeat(4096)}`,
      'https://localhost/a',
      'https://app.localhost/a',
      'https://127.0.0.1/a',
      'https://10.1/a',
      'https://3232235777/a',
      'https://192.168.1/a',
      'https://0x7f.1/a',
      'https://0x7f000001/a',
      'https://0177.0.0.1/a',
      'https://127.0.0.1./a',
      'https://[::1]/a',
      'https://[::ffff:127.0.0.1]/a',
      'https://[fd00::1]/a',
      'https://[fe80::1]/a',
      'https://[64:ff9b:1::a00:1]/a',
      'https://[2002:c0a8:101::1]/a',
      'http://169.254.169.254/latest',
    ]) {
      expect(clipUrl(address), address).toBeNull();
    }
  });
});
