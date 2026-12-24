// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  closePicker,
  getOverlayReturnFocus,
  openOverlay,
  openPicker,
  setOverlayReturnFocus,
  takeOverlayClose,
  updateOverlay,
} from '../../src/commands/overlays';

afterEach(() => {
  takeOverlayClose();
});

describe('overlay registry', () => {
  it('captures return focus once across an overlay chain and clears on close', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();

    openOverlay({ kind: 'palette', mode: 'all' });
    expect(getOverlayReturnFocus()).toBe(button);

    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    updateOverlay({ kind: 'recent', index: 1, held: true });
    expect(getOverlayReturnFocus()).toBe(button);

    expect(takeOverlayClose()).toBe(button);
    expect(getOverlayReturnFocus()).toBeNull();

    button.remove();
    other.remove();
  });

  it('knows a picker from an overlay that holds typing, and closes only the picker asked for', () => {
    expect(openPicker()).toBeNull();
    openOverlay({ kind: 'capture' });
    expect(openPicker()).toBeNull();
    openOverlay({ kind: 'palette', mode: 'newTab' });
    const picker = openPicker();
    expect(picker).toEqual({ kind: 'palette', mode: 'newTab' });
    // Another opened from it meanwhile stays.
    openOverlay({ kind: 'search' });
    closePicker(picker);
    expect(openPicker()).toEqual({ kind: 'search' });
    closePicker(openPicker());
    expect(openPicker()).toBeNull();
  });

  it('ignores empty move requests and allows overriding return focus', () => {
    openOverlay({ kind: 'move', noteIds: [] });
    expect(getOverlayReturnFocus()).toBeNull();

    const target = document.createElement('button');
    document.body.append(target);
    setOverlayReturnFocus(target);
    expect(takeOverlayClose()).toBe(target);
    target.remove();
  });
});
