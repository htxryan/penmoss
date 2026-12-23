/**
 * Loads a part of the app from its own chunk (`import('./…')`), so that asking again after a
 * failure can work. In a build, Vite asks for a chunk's stylesheet once in the page's life: when
 * that is what failed, a second import would bring the part in with no styles, so its stylesheet is
 * asked for here first.
 */
const NO_STYLES = /^Unable to preload CSS for (\S+)/;

function addStylesheet(href: string): Promise<void> {
  return new Promise((resolve, reject) => {
    document.querySelector(`link[rel="stylesheet"][href="${CSS.escape(href)}"]`)?.remove();
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error(`Unable to preload CSS for ${href}`));
    };
    document.head.append(link);
  });
}

export function partLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let missing: string | null = null;
  return async () => {
    if (missing) {
      await addStylesheet(missing);
      missing = null;
    }
    try {
      return await load();
    } catch (error) {
      missing = NO_STYLES.exec(error instanceof Error ? error.message : '')?.[1] ?? null;
      throw error;
    }
  };
}
