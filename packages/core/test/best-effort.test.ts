import { describe, expect, it } from 'vitest';
import { bestEffort } from '../src/best-effort';

describe('bestEffort', () => {
  it('returns the value of a succeeding sync callback', () => {
    expect(bestEffort(() => 42)).toBe(42);
  });

  it('returns undefined when a sync callback throws', () => {
    expect(
      bestEffort(() => {
        throw new Error('storage full');
      }),
    ).toBeUndefined();
  });

  it('resolves to the value of a fulfilling promise', async () => {
    await expect(bestEffort(Promise.resolve('ok'))).resolves.toBe('ok');
    await expect(bestEffort(async () => await Promise.resolve('async-ok'))).resolves.toBe(
      'async-ok',
    );
  });

  it('resolves to undefined when a promise or async callback rejects', async () => {
    await expect(bestEffort(Promise.reject(new Error('closed')))).resolves.toBeUndefined();
    await expect(
      bestEffort(async () => {
        await Promise.resolve();
        throw new Error('gone');
      }),
    ).resolves.toBeUndefined();
  });

  it('handles sync throw inside an async-typed callback cleanly', () => {
    const throwing = (): Promise<string> => {
      throw new Error('sync throw');
    };
    expect(bestEffort(throwing)).toBeUndefined();
  });

  it('resolves to undefined for null or undefined optional promises', async () => {
    await expect(bestEffort(null)).resolves.toBeUndefined();
    await expect(bestEffort(undefined)).resolves.toBeUndefined();
  });
});
