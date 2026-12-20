// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InlineNameField } from '../../src/shell/InlineNameField';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  host = null;
});

function mount(ui: React.ReactElement) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(ui));
  return host.querySelector('input')!;
}

function setValue(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('InlineNameField', () => {
  it('commits trimmed text once on Enter and ignores a following blur', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const input = mount(
      <InlineNameField
        initial="Notes"
        label="Folder Name"
        onCommit={onCommit}
        onCancel={onCancel}
      />,
    );
    expect(document.activeElement).toBe(input);
    setValue(input, '  Projects  ');
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      input.blur();
    });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('Projects', 'enter');
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancels on Escape and stops keydown propagation', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const parentKey = vi.fn();
    const input = mount(
      <div onKeyDown={parentKey}>
        <InlineNameField
          initial="Notes"
          label="Folder Name"
          onCommit={onCommit}
          onCancel={onCancel}
        />
      </div>,
    );
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalledWith('escape');
    expect(onCommit).not.toHaveBeenCalled();
    expect(parentKey).not.toHaveBeenCalled();
  });

  it('reports validation problems on Enter without closing, and cancels on blur', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const onProblem = vi.fn();
    const input = mount(
      <InlineNameField
        initial="Table"
        label="View Name"
        validate={(value) => (value === 'Taken' ? 'Already used' : null)}
        onProblem={onProblem}
        onCommit={onCommit}
        onCancel={onCancel}
      />,
    );
    setValue(input, 'Taken');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onProblem).toHaveBeenCalledWith('Already used');
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();

    act(() => {
      input.blur();
    });
    expect(onCancel).toHaveBeenCalledWith('blur');
  });

  it('allows committing empty string only when allowEmpty is true', () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const input = mount(
      <InlineNameField
        initial="Label"
        label="Display Name"
        allowEmpty
        onCommit={onCommit}
        onCancel={onCancel}
      />,
    );
    setValue(input, '   ');
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onCommit).toHaveBeenCalledWith('', 'enter');
    expect(onCancel).not.toHaveBeenCalled();
  });
});
