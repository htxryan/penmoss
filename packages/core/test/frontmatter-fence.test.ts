import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '../src/frontmatter-fence';

describe('splitFrontmatter', () => {
  it('cuts after the closing fence and one blank line', () => {
    expect(splitFrontmatter('---\ntitle: x\n---\n\nbody\n')).toEqual({
      frontmatter: '---\ntitle: x\n---\n\n',
      body: 'body\n',
    });
  });

  it('takes an empty frontmatter and CRLF line ends', () => {
    expect(splitFrontmatter('---\n---\n\nbody').body).toBe('body');
    expect(splitFrontmatter('---\r\ntitle: x\r\n---\r\n\r\nbody').body).toBe('body');
  });

  it('closes only on a line that is exactly ---', () => {
    const markdown = '---\ntitle: x\n----\n---\nbody';
    expect(splitFrontmatter(markdown)).toEqual({
      frontmatter: '---\ntitle: x\n----\n---\n',
      body: 'body',
    });
  });

  it('is all body without a fence or a closing line', () => {
    expect(splitFrontmatter('body')).toEqual({ frontmatter: '', body: 'body' });
    expect(splitFrontmatter('---\ntitle: x\nbody')).toEqual({
      frontmatter: '',
      body: '---\ntitle: x\nbody',
    });
  });
});
