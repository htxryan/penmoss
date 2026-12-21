import { describe, expect, it, vi } from 'vitest';
import type { AgentBlock, AgentKind } from '@penmoss/plugins/agent';
import { NotebookBusy } from '../src/local';
import {
  collectPluginSpecs,
  disambiguateNames,
  ServedSlot,
  timeoutPushScheduler,
  type CollectPluginSpecsOptions,
  type PushScheduler,
  type ServedSlotOptions,
  type SlotBusy,
} from '../src/local/served';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeKind(kind: string, notebooks: readonly string[] | null): AgentKind {
  return {
    kind,
    name: 'widget',
    pluginName: 'Acme',
    ext: 'widget',
    guide: 'Widget guide',
    shipped: false,
    notebooks,
    code: [],
  };
}

function makeBlock(block: string, notebooks: readonly string[] | null): AgentBlock {
  return {
    block,
    id: 'chart',
    name: 'Chart',
    pluginName: 'Acme',
    source: 'chart',
    picture: 'svg',
    guide: null,
    shipped: false,
    notebooks,
    code: [],
    view: null,
  };
}

describe('disambiguateNames', () => {
  it('keeps unique base names plain and qualifies only clashes', () => {
    const items = [
      { id: 1, title: 'Work', repo: 'ryan/work' },
      { id: 2, title: 'Personal', repo: 'ryan/personal-a' },
      { id: 3, title: 'Personal', repo: 'ryan/personal-b' },
    ];
    expect(
      disambiguateNames(
        items,
        (item) => item.title,
        (item) => item.repo,
      ).map(({ name, item }) => [name, item.id]),
    ).toEqual([
      ['Work', 1],
      ['Personal (ryan/personal-a)', 2],
      ['Personal (ryan/personal-b)', 3],
    ]);
  });

  it('handles an empty list', () => {
    expect(
      disambiguateNames(
        [],
        (item: string) => item,
        (item: string) => item,
      ),
    ).toEqual([]);
  });
});

describe('collectPluginSpecs', () => {
  it('merges kinds and blocks across notebooks and isolates a failing notebook', async () => {
    const errors: string[] = [];
    const options: CollectPluginSpecsOptions = {
      mapKinds: (list) => list.map((each) => ({ ...each, guide: `${each.guide ?? ''}!` })),
    };
    const specs = await collectPluginSpecs(
      [
        ['Work', 'w'],
        ['Broken', 'b'],
        ['Home', 'h'],
      ] as const,
      (name) => {
        if (name === 'Broken') return Promise.reject(new Error('boom'));
        return Promise.resolve({
          kinds: [makeKind('acme/widget', [name])],
          blocks: [makeBlock('acme/chart', [name])],
        });
      },
      (name, error) => errors.push(`${name}: ${(error as Error).message}`),
      options,
    );

    expect(errors).toEqual(['Broken: boom']);
    expect(specs.kinds).toHaveLength(1);
    expect(specs.kinds[0]!.notebooks).toEqual(['Work', 'Home']);
    expect(specs.kinds[0]!.guide).toBe('Widget guide!');
    expect(specs.blocks).toHaveLength(1);
    expect(specs.blocks[0]!.notebooks).toEqual(['Work', 'Home']);
  });

  it('preserves single-notebook specs without merging when single is true', async () => {
    const specs = await collectPluginSpecs(
      [['Solo', 's']] as const,
      () =>
        Promise.resolve({
          kinds: [makeKind('acme/widget', null)],
          blocks: [makeBlock('acme/chart', null)],
        }),
      () => {
        throw new Error('unexpected error');
      },
      { single: true },
    );
    expect(specs.kinds).toHaveLength(1);
    expect(specs.kinds[0]!.notebooks).toBeNull();
    expect(specs.blocks).toHaveLength(1);
    expect(specs.blocks[0]!.notebooks).toBeNull();
  });
});

describe('timeoutPushScheduler', () => {
  it('debounces schedule calls, honours override delays and cancels cleanly', () => {
    vi.useFakeTimers();
    try {
      const runs: number[] = [];
      const scheduler = timeoutPushScheduler(50, () => {
        runs.push(Date.now());
      });

      void scheduler.schedule();
      vi.advanceTimersByTime(30);
      void scheduler.schedule();
      vi.advanceTimersByTime(30);
      expect(runs).toHaveLength(0);
      vi.advanceTimersByTime(20);
      expect(runs).toHaveLength(1);

      void scheduler.schedule(100);
      vi.advanceTimersByTime(50);
      expect(runs).toHaveLength(1);
      void scheduler.cancel();
      vi.advanceTimersByTime(100);
      expect(runs).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('ServedSlot', () => {
  function makeRecorderScheduler(): {
    scheduler: PushScheduler;
    scheduled: (number | undefined)[];
    cancels: number;
  } {
    const state = {
      scheduled: [] as (number | undefined)[],
      cancels: 0,
      scheduler: {
        schedule(delayMs?: number) {
          state.scheduled.push(delayMs);
        },
        cancel() {
          state.cancels += 1;
        },
      } satisfies PushScheduler,
    };
    return state;
  }

  it('serializes use, withOpen and exclusive calls and pulls before stale use', async () => {
    const events: string[] = [];
    let fresh = false;
    const rec = makeRecorderScheduler();
    const options: ServedSlotOptions<{ readonly id: string }> = {
      usePurpose: 'test-use',
      runWithOpen: async (purpose, work) => {
        events.push(`open:${purpose}`);
        return work({ id: 'nb' });
      },
      isFresh: () => fresh,
      pullBeforeUse: () => {
        events.push('pull');
        fresh = true;
        return Promise.resolve();
      },
      onPush: () => Promise.resolve(false),
      push: rec.scheduler,
    };
    const slot = new ServedSlot(options);

    const readResult = await slot.use(false, (open) => {
      events.push(`read:${open.id}`);
      return 'ok';
    });
    expect(readResult).toBe('ok');
    expect(rec.scheduled).toEqual([]);

    await slot.use(true, (open) => {
      events.push(`write:${open.id}`);
    });
    expect(rec.scheduled).toEqual([undefined]);

    await slot.withOpen('plugins', (open) => {
      events.push(`plugins:${open.id}`);
      return Promise.resolve();
    });
    await slot.exclusive(() => {
      events.push('exclusive');
      return Promise.resolve();
    });
    await slot.idle();

    expect(events).toEqual([
      'pull',
      'open:test-use',
      'read:nb',
      'open:test-use',
      'write:nb',
      'open:plugins',
      'plugins:nb',
      'exclusive',
    ]);
  });

  it('refuses with NotebookBusy when ensureReady or the queue exceeds busy.waitMs', async () => {
    const gate = deferred();
    const rec = makeRecorderScheduler();
    const slot = new ServedSlot<string>({
      ensureReady: () => gate.promise,
      runWithOpen: async (_purpose, work) => work('nb'),
      isFresh: () => true,
      pullBeforeUse: () => Promise.resolve(),
      onPush: () => Promise.resolve(false),
      push: rec.scheduler,
    });
    const busy: SlotBusy = { waitMs: 25, name: 'Work' };
    let ran = false;

    await expect(
      slot.use(
        false,
        () => {
          ran = true;
        },
        busy,
      ),
    ).rejects.toThrow(NotebookBusy);
    expect(ran).toBe(false);

    gate.resolve();
    const hold = deferred();
    const holding = slot.exclusive(() => hold.promise);
    await expect(
      slot.use(
        false,
        () => {
          ran = true;
        },
        busy,
      ),
    ).rejects.toThrow(NotebookBusy);
    hold.resolve();
    await holding;
    expect(ran).toBe(false);
  });

  it('honours beforeUse errors and afterUse dirty overrides', async () => {
    const rec = makeRecorderScheduler();
    let blocked = true;
    let pulled = false;
    const slot = new ServedSlot<string>({
      runWithOpen: async (_purpose, work) => work('nb'),
      beforeUse: () => {
        if (blocked) throw new Error('cached failure');
      },
      isFresh: () => false,
      pullBeforeUse: () => {
        pulled = true;
        return Promise.resolve();
      },
      afterUse: () => true,
      onPush: () => Promise.resolve(false),
      push: rec.scheduler,
    });

    await expect(slot.use(false, () => 'nope')).rejects.toThrow('cached failure');
    expect(pulled).toBe(false);

    blocked = false;
    await expect(slot.use(false, () => 'yes')).resolves.toBe('yes');
    expect(pulled).toBe(true);
    expect(rec.scheduled).toEqual([undefined]);
  });

  it('handles pushNow clean, dirty, retry-on-error, schedulePush and stop', async () => {
    const rec = makeRecorderScheduler();
    let mode: 'clean' | 'dirty' | 'fail-retry' | 'fail-drop' = 'clean';
    const slot = new ServedSlot<string>({
      runWithOpen: async (_purpose, work) => work('nb'),
      isFresh: () => true,
      pullBeforeUse: () => Promise.resolve(),
      onPush: () => {
        if (mode === 'fail-retry' || mode === 'fail-drop') {
          return Promise.reject(new Error('offline'));
        }
        return Promise.resolve(mode === 'dirty');
      },
      onPushError: () => (mode === 'fail-retry' ? 60_000 : null),
      push: rec.scheduler,
    });

    await slot.pushNow();
    expect(rec.cancels).toBe(1);
    expect(rec.scheduled).toEqual([]);

    mode = 'dirty';
    await slot.pushNow();
    expect(rec.scheduled).toEqual([undefined]);

    mode = 'fail-retry';
    await slot.pushNow();
    expect(rec.scheduled).toEqual([undefined, 60_000]);

    mode = 'fail-drop';
    await slot.pushNow();
    expect(rec.scheduled).toEqual([undefined, 60_000]);

    await slot.schedulePush(1234);
    expect(rec.scheduled).toEqual([undefined, 60_000, 1234]);

    await slot.stop();
    expect(rec.cancels).toBe(2);
  });
});
