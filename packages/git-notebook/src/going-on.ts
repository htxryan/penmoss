/** How often a call still running says so: well within the sync's limit (90 s). */
const STILL_GOING_MS = 20_000;

/**
 * Tells the sync that a call is still going on, until it ends. A great many notes at once (a big
 * import, a big notebook's first sync) can take minutes to store, send or download in one call;
 * the sync's limit, which counts from the last thing it did, would stop that, and the next sync
 * would start it over. Only for a call that ends by itself when the host goes quiet: what runs it
 * (system git, the phone's git) has limits of its own.
 */
export async function goingOn<T>(tell: (() => void) | null, call: Promise<T>): Promise<T> {
  if (!tell) return call;
  const timer = setInterval(tell, STILL_GOING_MS);
  try {
    return await call;
  } finally {
    clearInterval(timer);
  }
}
