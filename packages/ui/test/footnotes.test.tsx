import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Footnotes } from '../src/panels/Footnotes';

// PEN-362: the Footnotes tab.
describe('Footnotes', () => {
  const onGo = () => undefined;

  it('lists footnotes by number with their text, and says which lack a definition or a use', () => {
    const html = renderToStaticMarkup(
      <Footnotes
        onGo={onGo}
        footnotes={[
          { number: 1, label: '1', text: 'First source.', target: 40 },
          { number: 2, label: null, text: 'An inline one', target: 12 },
          { number: 3, label: 'later', text: null, target: 20 },
          { number: null, label: 'spare', text: 'Nobody cites this.', target: 90 },
        ]}
      />,
    );
    expect(html).toContain('<span class="fn-number">1</span>');
    expect(html).toContain('First source.');
    // A numbered label needs no second name; an inline footnote and a named label have one.
    expect(html).not.toContain('[^1]');
    expect(html).toContain('<span class="fn-label">Inline</span>');
    expect(html).toContain('<span class="fn-label">[^later]</span>');
    expect(html).toContain('<span class="fn-text fn-missing">No Definition</span>');
    expect(html).toContain('<span class="fn-flag">Not Referenced</span>');
    expect(html.match(/data-event="note.footnotes.open"/g)).toHaveLength(4);
  });

  it('says how to add one when the note has none', () => {
    const html = renderToStaticMarkup(<Footnotes onGo={onGo} footnotes={[]} />);
    expect(html).toContain('No footnotes yet. Type <kbd>[^</kbd> in the note');
    expect(html).not.toContain('<ol');
  });
});
