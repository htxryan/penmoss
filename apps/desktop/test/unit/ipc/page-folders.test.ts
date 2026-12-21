import { describe, expect, it, vi } from 'vitest';
import { registerPageFolderIpc } from '../../../src/ipc/page-folders';
import { createIpcHarness, fakeEvent } from '../ipc-test-kit';

describe('registerPageFolderIpc', () => {
  const setup = () => {
    const harness = createIpcHarness();
    const deps = {
      openPageFolder: vi.fn(() => Promise.resolve({ path: '/tmp/page', changes: [] })),
      writePageFolder: vi.fn(() => Promise.resolve(true)),
      closePageFolder: vi.fn(),
      pageFolderApps: vi.fn(() => ({ vscode: true, terminals: [] })),
      openPageFolderIn: vi.fn(() => Promise.resolve(true)),
      launchClaudeCode: vi.fn(() => Promise.resolve(true)),
    };
    registerPageFolderIpc(harness.ipc, deps);
    return { harness, deps };
  };

  it('filters malformed file tuples and rejects unknown apps or terminals', async () => {
    const { harness, deps } = setup();
    const sender = { id: 1 };
    const event = fakeEvent('window', { sender });
    const bytes = new Uint8Array([1, 2, 3]);

    await harness.invoke('pageFolderOpen', { event }, 'nb/p1', 'x'.repeat(250), [
      ['index.html', bytes],
      ['removed.txt', null],
      [123, bytes],
      ['bad.bin', 'not-bytes'],
    ]);
    expect(deps.openPageFolder).toHaveBeenCalledWith(sender, 'nb/p1', 'x'.repeat(200), [
      ['index.html', bytes],
      ['removed.txt', null],
    ]);

    expect(
      await harness.invoke('pageFolderOpenIn', { event, gesture: true }, 'nb/p1', 'rm-rf', ''),
    ).toBe(false);
    expect(
      await harness.invoke('pageFolderLaunch', { event, gesture: true }, 'nb/p1', 'evil-term', ''),
    ).toBe(false);
    expect(deps.openPageFolderIn).not.toHaveBeenCalled();
    expect(deps.launchClaudeCode).not.toHaveBeenCalled();

    expect(
      await harness.invoke('pageFolderOpenIn', { event, gesture: true }, 'nb/p1', 'vscode', 'a.ts'),
    ).toBe(true);
    expect(
      await harness.invoke('pageFolderLaunch', { event, gesture: true }, 'nb/p1', 'ghostty', 'ctx'),
    ).toBe(true);
    expect(deps.openPageFolderIn).toHaveBeenCalledWith(sender, 'nb/p1', 'vscode', 'a.ts');
    expect(deps.launchClaudeCode).toHaveBeenCalledWith(sender, 'nb/p1', 'ghostty', 'ctx');

    expect(await harness.invoke('pageFolderClose', { event }, 'nb/p1')).toBe(true);
    expect(deps.closePageFolder).toHaveBeenCalledWith(sender, 'nb/p1');
  });

  it('refuses open-in and launch without a user gesture', async () => {
    const { harness, deps } = setup();
    expect(
      await harness.invoke(
        'pageFolderOpenIn',
        { caller: 'window', gesture: false },
        'k',
        'finder',
        '',
      ),
    ).toBe(false);
    expect(
      await harness.invoke(
        'pageFolderLaunch',
        { caller: 'window', gesture: false },
        'k',
        'terminal',
        '',
      ),
    ).toBe(false);
    expect(deps.openPageFolderIn).not.toHaveBeenCalled();
    expect(deps.launchClaudeCode).not.toHaveBeenCalled();
  });
});
