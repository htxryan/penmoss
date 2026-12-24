import { parseMarkdown, serializeMarkdown } from '@penmoss/core';
import { schema as coreSchema } from '@penmoss/core/schema';
import type { JSONContent } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { describe, expect, it, vi } from 'vitest';
import { renderMath } from '../src/extensions/math';
import { availableBlockItems } from '../src/extensions/block-items';
import { codeBlock, openEditor, paragraph, press, select, type } from './support/editor';
import { reportVisibleAtOnce, showAll } from '@penmoss/test-kit/intersection';
import { fakeDiagrams } from './support/diagrams';

/** An editor with the Mermaid plugin on (PEN-389), unless `plugins` says otherwise. */
const withDiagrams = (content?: JSONContent[], plugins = fakeDiagrams()) =>
  openEditor(content, { plugins });

type Collab = ReturnType<typeof openEditor>;

const markdownOf = (collab: Collab) =>
  serializeMarkdown({ frontmatter: null, doc: coreSchema.nodeFromJSON(collab.editor.getJSON()) });
const blocksOf = (markdown: string) =>
  (parseMarkdown(markdown).doc.toJSON() as JSONContent).content ?? [];

function keydown(target: Element, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
  );
}

describe('math input rules', () => {
  it('turns $…$ into inline math', () => {
    const collab = openEditor();
    type(collab.editor.view, 'Euler: $e^{i\\pi} + 1 = 0$ done');
    expect(collab.editor.getJSON().content?.[0]?.content?.[1]).toEqual({
      type: 'inlineMath',
      attrs: { latex: 'e^{i\\pi} + 1 = 0' },
    });
    expect(markdownOf(collab)).toBe('Euler: $e^{i\\pi} + 1 = 0$ done\n');
  });

  it('leaves prices and spaced dollars as text', () => {
    const collab = openEditor();
    type(collab.editor.view, 'From $5 to $6, or $ x $.');
    expect(collab.editor.state.doc.firstChild!.childCount).toBe(1);
    expect(markdownOf(collab)).toBe('From \\$5 to \\$6, or \\$ x \\$.\n');
  });

  it('turns $$ plus Enter into a block formula that opens for editing', async () => {
    const collab = openEditor();
    const { view } = collab.editor;
    type(view, '$$\n');
    expect(collab.editor.getJSON().content?.[0]).toEqual({
      type: 'blockMath',
      attrs: { latex: '' },
    });
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
    const field = await vi.waitFor(() => {
      const found = view.dom.querySelector<HTMLTextAreaElement>('textarea.pm-math-field');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(field.getAttribute('aria-label')).toBe('Formula (LaTeX)');
    field.value = '\\int_0^1 x^2 \\, dx = \\frac{1}{3}';
    field.dispatchEvent(new Event('input'));
    keydown(field, 'Enter', { ctrlKey: true });
    expect(markdownOf(collab)).toBe('$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$\n');
    expect(view.dom.querySelector('textarea')).toBeNull();
  });
});

describe('math rendering', () => {
  it('renders inline and block formulas with KaTeX', async () => {
    const collab = openEditor(
      blocksOf('Inline $a^2 + b^2$ here.\n\n$$\nc = \\sqrt{a^2 + b^2}\n$$\n'),
    );
    const dom = collab.editor.view.dom;
    await vi.waitFor(() => expect(dom.querySelectorAll('[data-state="rendered"]')).toHaveLength(2));
    expect(dom.querySelector('.pm-math-inline .katex')).not.toBeNull();
    expect(dom.querySelector('.pm-math-block .katex-display')).not.toBeNull();
  });

  it('shows the source and an error for invalid LaTeX, never an empty box', async () => {
    const invalid = await renderMath('\\frac{1', false);
    expect('error' in invalid && invalid.error).toMatch(/^KaTeX parse error/);
    const collab = openEditor(blocksOf('Bad $\\frac{1$ and\n\n$$\n\\begin{matrix}\n$$\n'));
    const dom = collab.editor.view.dom;
    await vi.waitFor(() => expect(dom.querySelectorAll('[data-state="error"]')).toHaveLength(2));
    const [inline, block] = dom.querySelectorAll('.pm-math');
    expect(inline!.querySelector('.pm-math-source')!.textContent).toBe('$\\frac{1$');
    expect(inline!.querySelector('.pm-math-error')!.textContent).toMatch(/KaTeX parse error/);
    expect(block!.querySelector('.pm-math-source')!.textContent).toBe('$$\n\\begin{matrix}\n$$');
  });

  it('edits an inline formula on click, saving on Enter and keeping it on Escape', async () => {
    const collab = openEditor(blocksOf('Area $\\pi r^2$.\n'));
    const { view } = collab.editor;
    const math = view.dom.querySelector<HTMLElement>('.pm-math-inline')!;
    await vi.waitFor(() => expect(math.querySelector('[data-state="rendered"]')).not.toBeNull());
    math.querySelector<HTMLElement>('.pm-math-output')!.click();
    const field = math.querySelector<HTMLInputElement>('input.pm-math-field')!;
    expect(field.value).toBe('\\pi r^2');
    field.value = '2\\pi r';
    keydown(field, 'Enter');
    expect(markdownOf(collab)).toBe('Area $2\\pi r$.\n');

    math.querySelector<HTMLElement>('.pm-math-output')!.click();
    const again = math.querySelector<HTMLInputElement>('input.pm-math-field')!;
    again.value = 'changed';
    keydown(again, 'Escape');
    expect(markdownOf(collab)).toBe('Area $2\\pi r$.\n');
  });

  it('keeps a new formula on Escape (B4)', async () => {
    const collab = openEditor(blocksOf('$$\n$$\n'));
    const math = collab.editor.view.dom.querySelector<HTMLElement>('.pm-math')!;
    await vi.waitFor(() => expect(math.querySelector('[data-state="empty"]')).not.toBeNull());
    math.querySelector<HTMLElement>('.pm-math-output')!.click();
    const field = math.querySelector<HTMLTextAreaElement>('textarea.pm-math-field')!;
    field.value = 'e^{i\\pi}+1=0';
    keydown(field, 'Escape');
    expect(markdownOf(collab)).toBe('$$\ne^{i\\pi}+1=0\n$$\n');
  });

  it('opens a selected formula with Enter', () => {
    const collab = openEditor(blocksOf('Area $\\pi r^2$.\n'));
    const { view } = collab.editor;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 6)));
    expect(press(view, 'Enter')).toBe(true);
    expect(view.dom.querySelector('input.pm-math-field')).not.toBeNull();
  });

  it('renders without writing to the document', async () => {
    const source = openEditor(blocksOf('$x$\n\n$$\ny\n$$\n'));
    const target = openEditor();
    const writes: Uint8Array[] = [];
    target.replica.onUpdate((update, origin) => {
      if (origin !== 'remote') writes.push(update);
    });
    target.replica.applyUpdate(source.replica.encodeStateAsUpdate(), 'remote');
    await vi.waitFor(() =>
      expect(target.editor.view.dom.querySelectorAll('[data-state="rendered"]')).toHaveLength(2),
    );
    expect(writes).toEqual([]);
  });
});

describe('mermaid blocks', () => {
  it('offers Diagram: Mermaid only while a plugin draws it', () => {
    const plugins = fakeDiagrams();
    const collab = withDiagrams(undefined, plugins);
    const ids = () => availableBlockItems(collab.editor).map((item) => item.id);
    expect(ids()).toContain('mermaid');
    plugins.set(false);
    expect(ids()).not.toContain('mermaid');
  });

  it('adds a diagram with an edit/preview toggle to mermaid code blocks only', () => {
    const collab = withDiagrams([
      codeBlock('graph TD\n  A --> B', 'mermaid'),
      codeBlock('x', 'ts'),
    ]);
    const [diagram, plain] = collab.editor.view.dom.querySelectorAll<HTMLElement>('.pm-code-block');
    expect(diagram!.dataset['mode']).toBe('preview');
    expect(diagram!.querySelector('.pm-diagram')).not.toBeNull();
    const toggle = diagram!.querySelector<HTMLButtonElement>('button.pm-diagram-toggle')!;
    expect(toggle.getAttribute('aria-label')).toBe('Edit Diagram');
    toggle.click();
    expect(diagram!.dataset['mode']).toBe('edit');
    expect(toggle.getAttribute('aria-label')).toBe('Preview Diagram');
    expect(plain!.querySelector('.pm-diagram')).toBeNull();
  });

  it('starts an empty diagram in edit mode, and switches views when the language changes', () => {
    const collab = withDiagrams();
    const { view } = collab.editor;
    type(view, '```mermaid\n');
    const block = () => view.dom.querySelector<HTMLElement>('.pm-code-block')!;
    expect(block().dataset['mode']).toBe('edit');
    expect(block().dataset['diagram']).toBe('empty');
    const picker = block().querySelector('select')!;
    picker.value = 'ts';
    picker.dispatchEvent(new Event('change'));
    expect(block().querySelector('.pm-diagram')).toBeNull();
  });

  it('shows the source and Mermaid’s message for an invalid diagram', async () => {
    const collab = withDiagrams([codeBlock('graph TD\n  A -->', 'mermaid'), paragraph('after')]);
    const block = collab.editor.view.dom.querySelector<HTMLElement>('.pm-code-block')!;
    await vi.waitFor(() => expect(block.dataset['diagram']).toBe('error'), { timeout: 10_000 });
    expect(block.querySelector('.pm-diagram-error')!.textContent).toMatch(/^Mermaid: /);
    expect(block.querySelector('code')!.textContent).toBe('graph TD\n  A -->');
    // The block still serialises as a fenced mermaid block.
    expect(markdownOf(collab)).toBe('```mermaid\ngraph TD\n  A -->\n```\n\nafter\n');
    select(collab.editor.view, 2);
  });

  it('shows the plugin’s picture as an image, drawn in the theme’s colours', async () => {
    const plugins = fakeDiagrams();
    const collab = withDiagrams([codeBlock('graph TD\n  A --> B', 'mermaid')], plugins);
    const block = collab.editor.view.dom.querySelector<HTMLElement>('.pm-code-block')!;
    await vi.waitFor(() => expect(block.dataset['diagram']).toBe('rendered'));
    const picture = block.querySelector<HTMLImageElement>('img.pm-diagram-picture')!;
    expect(picture.src).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    // Sized from the SVG's viewBox before it decodes, so the note doesn't jump.
    expect([picture.width, picture.height]).toEqual([120, 80]);
    expect(block.querySelector('svg')).toBeNull();
    expect(plugins.asked[0]).toMatchObject({ language: 'mermaid', source: 'graph TD\n  A --> B' });
    expect(Object.keys(plugins.asked[0]!.theme.colours)).toEqual(
      expect.arrayContaining(['bg', 'fg', 'accent', 'font']),
    );
  });

  it('is a plain code block while no plugin draws it, and draws once one is turned on', async () => {
    const plugins = fakeDiagrams();
    plugins.on = false;
    const collab = withDiagrams([codeBlock('graph TD\n  A --> B', 'mermaid')], plugins);
    const block = () => collab.editor.view.dom.querySelector<HTMLElement>('.pm-code-block')!;
    expect(block().querySelector('.pm-diagram')).toBeNull();
    // Not offered: only kept, as a fence name the picker doesn't list.
    const listed = [...block().querySelectorAll('option:not([data-custom])')];
    expect(listed.map((o) => (o as HTMLOptionElement).value)).not.toContain('mermaid');
    expect(block().querySelector('select')!.value).toBe('mermaid');
    plugins.set(true);
    await vi.waitFor(() => expect(block().dataset['diagram']).toBe('rendered'));
    plugins.set(false);
    await vi.waitFor(() => expect(block().querySelector('.pm-diagram')).toBeNull());
    expect(markdownOf(collab)).toBe('```mermaid\ngraph TD\n  A --> B\n```\n');
  });

  it('keeps the source showing when its plugin comes on with the caret in it', async () => {
    const plugins = fakeDiagrams();
    plugins.on = false;
    const collab = withDiagrams([codeBlock('graph TD\n  A --> B', 'mermaid')], plugins);
    const { editor } = collab;
    editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1);
    plugins.set(true);
    const block = () => editor.view.dom.querySelector<HTMLElement>('.pm-code-block')!;
    await vi.waitFor(() => expect(block().dataset['diagram']).toBe('rendered'));
    expect(block().dataset['mode']).toBe('edit');
  });
});

describe('the formula field with peers', () => {
  /** Two editors on one note, each sending its own changes to the other. */
  function pair(markdown: string): [Collab, Collab] {
    const a = openEditor(blocksOf(markdown));
    const b = openEditor();
    b.replica.applyUpdate(a.replica.encodeStateAsUpdate(), 'remote');
    a.replica.onUpdate((update, origin) => {
      if (origin !== 'remote') b.replica.applyUpdate(update, 'remote');
    });
    b.replica.onUpdate((update, origin) => {
      if (origin !== 'remote') a.replica.applyUpdate(update, 'remote');
    });
    return [a, b];
  }

  function formulaPos(collab: Collab): number {
    let found = -1;
    collab.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'inlineMath' && found === -1) found = pos;
      return found === -1;
    });
    return found;
  }

  function openField(collab: Collab): HTMLInputElement {
    collab.editor.view.dom.querySelector<HTMLElement>('.pm-math-inline .pm-math-output')!.click();
    return collab.editor.view.dom.querySelector<HTMLInputElement>('input.pm-math-field')!;
  }

  function peerSets(peer: Collab, latex: string) {
    const { view } = peer.editor;
    view.dispatch(view.state.tr.setNodeAttribute(formulaPos(peer), 'latex', latex));
  }

  it('keeps a peer’s edit when the local field closes unchanged', () => {
    const [a, b] = pair('Area $x$.\n');
    const field = openField(a);
    peerSets(b, 'y');
    field.dispatchEvent(new FocusEvent('blur'));
    expect(markdownOf(a)).toBe('Area $y$.\n');
    expect(markdownOf(b)).toBe('Area $y$.\n');
  });

  it('saves a local edit when no peer changed the formula', () => {
    const [a, b] = pair('Area $x$.\n');
    const field = openField(a);
    field.value = 'z';
    field.dispatchEvent(new FocusEvent('blur'));
    expect(markdownOf(b)).toBe('Area $z$.\n');
  });

  it('keeps the peer’s version when both changed, and offers the local one', () => {
    const [a, b] = pair('Area $x$.\n');
    const field = openField(a);
    field.value = 'mine';
    peerSets(b, 'theirs');
    field.dispatchEvent(new FocusEvent('blur'));
    expect(markdownOf(b)).toBe('Area $theirs$.\n');
    const notice = a.editor.view.dom.querySelector<HTMLElement>('.pm-math-conflict')!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain('mine');
    notice.querySelector<HTMLButtonElement>('button[data-choice="mine"]')!.click();
    expect(markdownOf(b)).toBe('Area $mine$.\n');
    expect(a.editor.view.dom.querySelector('.pm-math-conflict')).toBeNull();
  });

  it('keeps the field open while a peer edits elsewhere in the paragraph', () => {
    const [a, b] = pair('Area $x$.\n');
    const field = openField(a);
    field.value = 'w';
    b.editor.view.dispatch(b.editor.state.tr.insertText('Big ', 1));
    expect(field.isConnected).toBe(true);
    keydown(field, 'Enter');
    expect(markdownOf(b)).toBe('Big Area $w$.\n');
  });

  it('saves typed LaTeX when the editor closes (switching notes)', () => {
    const [a, b] = pair('Area $x$.\n');
    const field = openField(a);
    field.value = 'v';
    a.destroy();
    expect(markdownOf(b)).toBe('Area $v$.\n');
  });

  it('puts the formula back with the typed LaTeX when a peer deletes it mid-edit', async () => {
    const [a, b] = pair('Area $x$ here.\n');
    const field = openField(a);
    field.value = 'kept';
    const pos = formulaPos(b);
    b.editor.view.dispatch(b.editor.state.tr.delete(pos, pos + 1));
    await vi.waitFor(() => expect(markdownOf(b)).toBe('Area $kept$ here.\n'));
  });

  it('lets a peer delete a formula whose field is open but unchanged', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const [a, b] = pair('Area $x$ here.\n');
      openField(a);
      const pos = formulaPos(b);
      b.editor.view.dispatch(b.editor.state.tr.delete(pos, pos + 1));
      await vi.advanceTimersByTimeAsync(20);
      expect(markdownOf(a)).toBe('Area  here.\n');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('diagrams off screen', () => {
  it('draws every diagram for paper, which shows the whole note (A2054)', async () => {
    reportVisibleAtOnce(false);
    try {
      const collab = withDiagrams([codeBlock('graph TD\n  A --> B', 'mermaid')], fakeDiagrams());
      const block = collab.editor.view.dom.querySelector<HTMLElement>('.pm-code-block')!;
      expect(block.dataset['diagram']).toBe('pending');
      window.dispatchEvent(new Event('beforeprint'));
      await vi.waitFor(() => expect(block.dataset['diagram']).toBe('rendered'));
    } finally {
      reportVisibleAtOnce(true);
    }
  });

  it('draws a diagram only once it is near the viewport', async () => {
    reportVisibleAtOnce(false);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const collab = withDiagrams([
        codeBlock('graph TD\n  A -->', 'mermaid'),
        paragraph('between'),
        codeBlock('graph TD\n  B -->', 'mermaid'),
      ]);
      const [first, second] =
        collab.editor.view.dom.querySelectorAll<HTMLElement>('.pm-code-block');
      await vi.advanceTimersByTimeAsync(50);
      expect(first!.dataset['diagram']).toBe('pending');
      expect(second!.dataset['diagram']).toBe('pending');
      vi.useRealTimers();
      showAll();
      await vi.waitFor(() => expect(first!.dataset['diagram']).toBe('error'), { timeout: 10_000 });
      await vi.waitFor(() => expect(second!.dataset['diagram']).toBe('error'), { timeout: 10_000 });
    } finally {
      vi.useRealTimers();
      reportVisibleAtOnce(true);
    }
  });
});

describe('untrusted diagram and formula input', () => {
  it('never follows a link inside a drawn diagram', () => {
    const collab = withDiagrams([codeBlock('graph TD\n  A --> B', 'mermaid')]);
    const output = collab.editor.view.dom.querySelector<HTMLElement>('.pm-diagram-output')!;
    const link = document.createElement('a');
    link.setAttribute('href', 'https://example.com/');
    output.append(link);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('caps the size of a formula', async () => {
    const result = await renderMath('\\rule{100000em}{1em}', false);
    expect('html' in result && result.html).toMatch(/width:\s*20em/);
  });
});
