import { describe, expect, it } from 'vitest';
import { sizedSvg, themeVariables } from '../src/picture';

describe('the picture Mermaid answers', () => {
  it('takes its natural size from the viewBox, as an image needs', () => {
    const svg =
      '<svg id="m" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: 120.5px;" viewBox="-8 -8 120.5 64.2"><g/></svg>';
    expect(sizedSvg(svg)).toBe(
      '<svg width="121" height="65" id="m" xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 120.5 64.2"><g/></svg>',
    );
  });

  it('leaves an SVG without a viewBox alone', () => {
    expect(sizedSvg('<svg width="10"></svg>')).toBe('<svg width="10"></svg>');
  });

  it('draws in the app’s theme', () => {
    const colours = {
      bg: 'rgb(0, 0, 0)',
      fg: 'rgb(255, 255, 255)',
      muted: 'gray',
      accent: 'green',
      border: 'silver',
      raised: 'black',
      sidebar: 'black',
      note: 'yellow',
      font: '',
    };
    expect(themeVariables(colours, true)).toMatchObject({
      darkMode: true,
      background: 'rgb(0, 0, 0)',
      nodeBorder: 'green',
      fontFamily: 'system-ui, sans-serif',
    });
  });
});
