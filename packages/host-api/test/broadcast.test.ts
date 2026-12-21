import { describe, expect, it, vi } from 'vitest';
import {
  createTabBroadcastHub,
  EXTENSION_BROADCAST_CHANNEL,
  postTabBroadcast,
  RELAY_APP_BROADCAST_CHANNEL,
  type BroadcastChannelLike,
} from '../src/broadcast';

describe('createTabBroadcastHub', () => {
  it('routes typed messages via addEventListener and unsubscribes cleanly', () => {
    const listeners = new Set<(event: MessageEvent<unknown>) => void>();
    const posted: unknown[] = [];
    const closed = vi.fn();
    const fake: BroadcastChannelLike = {
      onmessage: null,
      postMessage: (m) => posted.push(m),
      close: closed,
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
    };

    const hub = createTabBroadcastHub(EXTENSION_BROADCAST_CHANNEL, fake);
    const stored = vi.fn();
    const prefs = vi.fn();
    const offStored = hub.subscribe('stored', stored);
    hub.subscribe('prefs', prefs);

    for (const fn of listeners) fn({ data: { kind: 'stored', ids: ['a'] } } as MessageEvent);
    for (const fn of listeners) fn({ data: { kind: 'prefs' } } as MessageEvent);
    for (const fn of listeners) fn({ data: { kind: 'unknown' } } as MessageEvent);

    expect(stored).toHaveBeenCalledWith({ kind: 'stored', ids: ['a'] });
    expect(prefs).toHaveBeenCalledTimes(1);

    offStored();
    for (const fn of listeners) fn({ data: { kind: 'stored', ids: null } } as MessageEvent);
    expect(stored).toHaveBeenCalledTimes(1);

    hub.post({ kind: 'list' });
    expect(posted).toEqual([{ kind: 'list' }]);

    hub.close();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });

  it('falls back to .onmessage when a test double omits addEventListener', () => {
    const posted: unknown[] = [];
    const fake: BroadcastChannelLike = {
      onmessage: null,
      postMessage: (m) => posted.push(m),
      close: vi.fn(),
    };

    const hub = createTabBroadcastHub(RELAY_APP_BROADCAST_CHANNEL, fake);
    const list = vi.fn();
    hub.subscribe('list', list);
    fake.onmessage?.({ data: { kind: 'list' } } as MessageEvent);
    expect(list).toHaveBeenCalledTimes(1);

    hub.close();
    expect(fake.onmessage).toBeNull();
  });

  it('handles null channel and postTabBroadcast gracefully', () => {
    const inert = createTabBroadcastHub(EXTENSION_BROADCAST_CHANNEL, null);
    expect(() => inert.post({ kind: 'backend' })).not.toThrow();
    expect(() => inert.close()).not.toThrow();
    expect(() => postTabBroadcast(EXTENSION_BROADCAST_CHANNEL, { kind: 'prefs' })).not.toThrow();
  });
});
