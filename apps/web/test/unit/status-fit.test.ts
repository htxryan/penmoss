import { describe, expect, it } from 'vitest';

import { fittingFields } from '../../src/notes/status-fit';

describe('fittingFields (PEN-311 item 8)', () => {
  const options = { gap: 10, more: 20 };

  it('shows every field when they all fit, with no room kept for More', () => {
    expect(fittingFields([50, 50, 50], 170, options)).toBe(3);
  });

  it('hides fields from the end, leaving room for More', () => {
    // Two fields and More: 50 + 10 + 50 + 10 + 20 = 140.
    expect(fittingFields([50, 50, 50], 169, options)).toBe(2);
    expect(fittingFields([50, 50, 50], 140, options)).toBe(2);
    expect(fittingFields([50, 50, 50], 139, options)).toBe(1);
  });

  it('shows only More when not even one field fits beside it', () => {
    expect(fittingFields([50, 50], 60, options)).toBe(0);
  });

  it('shows nothing for no fields', () => {
    expect(fittingFields([], 0, options)).toBe(0);
  });
});
