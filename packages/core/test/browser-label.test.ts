import { describe, expect, it } from 'vitest';
import { analyticsOs, browserLabel, browserName } from '../src/ui-data/browser-label';

describe('browser-label', () => {
  it('identifies browser families including Chromium variants', () => {
    expect(
      browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/142.0.0.0 Edg/142.0.0.0'),
    ).toBe('Edge');
    expect(browserName('Mozilla/5.0 Brave Chrome/142.0.0.0')).toBe('Brave');
    expect(browserName('Mozilla/5.0 Chrome/142.0.0.0 Vivaldi/6.9')).toBe('Vivaldi');
    expect(browserName('Mozilla/5.0 Chrome/142.0.0.0 OPR/114.0')).toBe('Opera');
    expect(browserName('Mozilla/5.0 Firefox/133.0')).toBe('Firefox');
    expect(browserName('Mozilla/5.0 Safari/605.1.15')).toBe('Safari');
    expect(browserName('curl/8')).toBe('Browser');
  });

  it('formats browser and system labels and detects iPadOS touch screens', () => {
    expect(
      browserLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0.0.0 Safari/537.36'),
    ).toBe('Chrome on Windows');
    expect(browserLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 0)).toBe(
      'Safari on Mac',
    );
    expect(browserLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5)).toBe(
      'Safari on iPad',
    );
    expect(browserLabel('curl/8')).toBe('Browser');
  });

  it('maps user agents to canonical analytics OS names', () => {
    expect(analyticsOs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('macos');
    expect(analyticsOs('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(analyticsOs('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(analyticsOs('Mozilla/5.0 (Linux; Android 15)')).toBe('android');
    expect(analyticsOs('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)')).toBe('other');
    expect(analyticsOs('curl/8')).toBe('other');
  });
});
