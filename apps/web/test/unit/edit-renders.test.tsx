// @vitest-environment happy-dom
/**
 * An edit to the open note draws only what shows it (A1788): never the app, the shell or the
 * folder tree's rows, though the note's entry in every list changes. Which components drew comes
 * from React's DevTools hook, set up before React loads: a component drew in a commit when its
 * fiber is new to that commit's tree and did work (React's PerformedWork flag, as DevTools reads it).
 */
import { afterEach, describe, expect, it } from 'vitest';

interface Fiber {
  readonly type: unknown;
  readonly flags: number;
  readonly alternate: Fiber | null;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
}

const PERFORMED_WORK = 1;
const drew = new Map<string, number>();
let previous = new WeakSet<Fiber>();

function nameOf(type: unknown): string | null {
  if (typeof type === 'function') {
    const named = type as { readonly displayName?: string; readonly name?: string };
    return named.displayName ?? named.name ?? null;
  }
  if (type && typeof type === 'object') {
    const wrapped = type as { readonly displayName?: string; readonly type?: unknown };
    return wrapped.displayName ?? (wrapped.type ? nameOf(wrapped.type) : null);
  }
  return null;
}

function visit(fiber: Fiber | null, seen: WeakSet<Fiber>): void {
  for (let each = fiber; each; each = each.sibling) {
    seen.add(each);
    const name = nameOf(each.type);
    if (name && each.alternate && !previous.has(each) && (each.flags & PERFORMED_WORK) !== 0) {
      drew.set(name, (drew.get(name) ?? 0) + 1);
    }
    visit(each.child, seen);
  }
}

(globalThis as Record<string, unknown>)['__REACT_DEVTOOLS_GLOBAL_HOOK__'] = {
  supportsFiber: true,
  renderers: new Map(),
  isDisabled: false,
  inject: () => 1,
  checkDCE: () => undefined,
  onCommitFiberUnmount: () => undefined,
  onPostCommitFiberRoot: () => undefined,
  onCommitFiberRoot: (_id: number, root: { readonly current: Fiber }) => {
    const seen = new WeakSet<Fiber>();
    visit(root.current.child, seen);
    previous = seen;
  },
};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let stop: () => void = () => undefined;
afterEach(() => stop());

describe('an edit to the open note', () => {
  it('draws neither the app, the shell nor the tree’s rows', async () => {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { App } = await import('../../src/App');
    const { InSources, oneSource } = await import('./support/one-source');
    const Y = await import('@y/y');
    const { NOTE_ROOT } = await import('@penmoss/model/replica');
    const one = await oneSource();
    const ids = Array.from({ length: 150 }, (_, i) =>
      one.source.notes.create(new Date(Date.UTC(2026, 11, 5, 9, 0, i)), { title: `Note ${i}` }),
    );
    const id = ids[0]!;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    stop = () => {
      act(() => root.unmount());
      host.remove();
      one.stop();
    };
    const settle = async () => {
      for (let i = 0; i < 10; i++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      }
    };
    act(() =>
      root.render(
        <InSources sources={one.sources}>
          <App location={{ pathname: `/notes/${id}`, search: '' }} />
        </InSources>,
      ),
    );
    await settle();
    expect(host.querySelectorAll('.note-row')).toHaveLength(150);

    drew.clear();
    for (let n = 0; n < 3; n++) {
      await act(() =>
        one.source.notes.editNote(id, (doc) => {
          const paragraph = new Y.Node('paragraph');
          const body = doc.get(NOTE_ROOT);
          body.insert(body.length, [paragraph]);
          paragraph.insert(0, `Typed ${n}`);
        }),
      );
      await settle();
    }
    // The edit reached the views that show the note.
    expect(drew.get('StatusBar')).toBeGreaterThan(0);
    for (const name of ['App', 'NotesShell', 'ShellSidebar', 'SidebarBody', 'NoteTreeRow']) {
      expect(drew.get(name) ?? 0, name).toBe(0);
    }
  }, 60_000);

  it('draws neither NoteView nor its metadata when another note is edited (PEN-408)', async () => {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { App } = await import('../../src/App');
    const { InSources, oneSource } = await import('./support/one-source');
    const Y = await import('@y/y');
    const { NOTE_ROOT } = await import('@penmoss/model/replica');
    const one = await oneSource();
    const ids = Array.from({ length: 20 }, (_, i) =>
      one.source.notes.create(new Date(Date.UTC(2026, 11, 5, 9, 0, i)), { title: `Note ${i}` }),
    );
    const id = ids[0]!;
    const otherId = ids[1]!;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    stop = () => {
      act(() => root.unmount());
      host.remove();
      one.stop();
    };
    const settle = async () => {
      for (let i = 0; i < 10; i++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      }
    };
    act(() =>
      root.render(
        <InSources sources={one.sources}>
          <App location={{ pathname: `/notes/${id}`, search: '' }} />
        </InSources>,
      ),
    );
    await settle();
    expect(host.querySelectorAll('.note-row')).toHaveLength(20);

    drew.clear();
    for (let n = 0; n < 3; n++) {
      await act(() =>
        one.source.notes.editNote(otherId, (doc) => {
          const paragraph = new Y.Node('paragraph');
          const body = doc.get(NOTE_ROOT);
          body.insert(body.length, [paragraph]);
          paragraph.insert(0, `Other edit ${n}`);
        }),
      );
      await act(() => one.source.notes.refreshLocal());
      await settle();
    }
    for (const name of [
      'NoteView',
      'StatusBar',
      'PinnedMetadata',
      'NoteKeyChip',
      'NoteKeyConflictBanner',
    ]) {
      expect(drew.get(name) ?? 0, name).toBe(0);
    }
  }, 60_000);
});
