/**
 * Block saves in flight (PEN-296 T5): from a block editor's Done until the note has the block.
 * A window that closes meanwhile waits for them (`onBeforeClose`), so a drawing is never lost to
 * a closing window.
 */
const inFlight = new Set<Promise<void>>();

/** Counts `save` in flight until it settles. */
export function trackBlockSave(save: Promise<unknown>): void {
  const settled = save.then(
    () => undefined,
    () => undefined,
  );
  inFlight.add(settled);
  void settled.then(() => inFlight.delete(settled));
}

/** Resolves once every save in flight has settled, or after `ms`, whichever is first. */
export function blockSavesSettled(ms: number): Promise<void> {
  if (inFlight.size === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void Promise.all([...inFlight]).then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
