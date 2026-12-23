// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partLoader } from '../../src/load-part';

const HREF = 'http://localhost/assets/graph-1.css';

/** The stylesheets asked for, kept off the page: happy-dom would fetch them. */
function askedFor(): HTMLLinkElement[] {
  const links: HTMLLinkElement[] = [];
  vi.spyOn(document.head, 'append').mockImplementation((link) => {
    links.push(link as HTMLLinkElement);
  });
  return links;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('asking again for a part that failed to load', () => {
  it('brings its stylesheet first when that is what failed', async () => {
    const links = askedFor();
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error(`Unable to preload CSS for ${HREF}`))
      .mockResolvedValue('graph');
    const ask = partLoader(load);
    await expect(ask()).rejects.toThrow('Unable to preload CSS');

    const again = ask();
    expect(links.map((link) => link.href)).toEqual([HREF]);
    expect(load).toHaveBeenCalledTimes(1);
    links[0]!.dispatchEvent(new Event('load'));
    await expect(again).resolves.toBe('graph');
  });

  it('asks for the code alone when the styles were not the trouble', async () => {
    const links = askedFor();
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
      .mockResolvedValue('graph');
    const ask = partLoader(load);
    await expect(ask()).rejects.toThrow('Failed to fetch');
    await expect(ask()).resolves.toBe('graph');
    expect(links).toEqual([]);
  });
});
