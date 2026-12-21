/**
 * Runs a best-effort side effect whose failure is intentionally ignored (such as writing to
 * `sessionStorage`, cancelling an already-closed reader, or removing a temporary file).
 *
 * Prefer this over empty `catch {}` blocks or `.catch(() => {})` so every silent failure is
 * explicit and greppable (`penmoss/no-empty-catch`, PEN-411).
 */
export function bestEffort<T>(work: PromiseLike<T> | null | undefined): Promise<T | undefined>;
export function bestEffort<T>(work: () => PromiseLike<T>): Promise<T | undefined>;
export function bestEffort<T>(work: () => T): T | undefined;
export function bestEffort<T>(
  work: PromiseLike<T> | null | undefined | (() => T | PromiseLike<T>),
): T | undefined | Promise<T | undefined> {
  if (work == null) return Promise.resolve(undefined);
  if (typeof work === 'function') {
    try {
      const value = work();
      if (isPromiseLike(value)) {
        // eslint-disable-next-line penmoss/no-empty-catch -- canonical best-effort swallow
        return Promise.resolve(value).catch(() => undefined);
      }
      return value;
    } catch {
      return undefined;
    }
  }
  // eslint-disable-next-line penmoss/no-empty-catch -- canonical best-effort swallow
  return Promise.resolve(work).catch(() => undefined);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}
