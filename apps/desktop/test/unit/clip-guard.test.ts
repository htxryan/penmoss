/** Web clips on the Mac (PEN-213): Chromium's errors as a clip's reasons. */
import { describe, expect, it } from 'vitest';
import { reasonOfError } from '../../src/clip-guard';

describe('reasonOfError', () => {
  it('reads Chromium’s errors', () => {
    expect(reasonOfError('net::ERR_INTERNET_DISCONNECTED')).toBe('offline');
    expect(reasonOfError('TimeoutError The operation was aborted')).toBe('timeout');
    expect(reasonOfError('net::ERR_TOO_MANY_REDIRECTS')).toBe('redirects');
    expect(reasonOfError('net::ERR_NAME_NOT_RESOLVED')).toBe('network');
  });
});
