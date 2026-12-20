// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  getOverlayReturnFocus,
  openOverlay,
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
