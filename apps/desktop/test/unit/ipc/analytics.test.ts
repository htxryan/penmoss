import { describe, expect, it, vi } from 'vitest';
import { registerAnalyticsIpc } from '../../../src/ipc/analytics';
import { createIpcHarness } from '../ipc-test-kit';

describe('registerAnalyticsIpc', () => {
  const defaultStatus = { consent: 'undecided', sharing: false };

  const setup = () => {
    const harness = createIpcHarness();
    const analytics = {
      recordPage: vi.fn(),
      status: vi.fn(() => Promise.resolve(defaultStatus)),
      answer: vi.fn((consent: 'yes' | 'no') =>
        Promise.resolve({ consent, sharing: consent === 'yes' }),
      ),
      setSharing: vi.fn((on: boolean) => Promise.resolve({ consent: 'yes', sharing: on })),
      resetId: vi.fn(() => Promise.resolve(defaultStatus)),
      forget: vi.fn(() => Promise.resolve({ events: 0 })),
      page: vi.fn(() => Promise.resolve({ items: [], total: 0 })),
      preview: vi.fn(() => Promise.resolve({ events: 0, logs: 0 })),
      setLimits: vi.fn(() => Promise.resolve(defaultStatus)),
      limits: { eventsDays: 30, eventsMb: 5, logsDays: 7, logsMb: 2 },
    };
    const logFile = {
      path: '/tmp/penmoss.log',
      write: vi.fn(),
      flushed: vi.fn(() => Promise.resolve(undefined)),
      report: vi.fn(() => Promise.resolve({ text: '', bytes: 0 })),
    };
    const showItemInFolder = vi.fn();
    registerAnalyticsIpc(harness.ipc, {
      analytics: analytics as never,
      logFile: logFile as never,
      showItemInFolder,
    });
    return { harness, analytics, logFile, showItemInFolder };
  };

  it('requires a gesture to turn sharing on, but not to answer no or turn sharing off', async () => {
    const { harness, analytics } = setup();
    await harness.invoke('analyticsAnswer', { caller: 'main', gesture: false }, 'yes');
    expect(analytics.answer).not.toHaveBeenCalled();

    await harness.invoke('analyticsAnswer', { caller: 'main', gesture: false }, 'no');
    expect(analytics.answer).toHaveBeenCalledWith('no');

    await harness.invoke('analyticsSetSharing', { caller: 'main', gesture: false }, true);
    expect(analytics.setSharing).not.toHaveBeenCalled();

    await harness.invoke('analyticsSetSharing', { caller: 'main', gesture: false }, false);
    expect(analytics.setSharing).toHaveBeenCalledWith(false);

    await harness.invoke('analyticsSetSharing', { caller: 'main', gesture: true }, true);
    expect(analytics.setSharing).toHaveBeenCalledWith(true);
  });

  it('forwards page events, filters log messages, flushes before showing log, and scrubs names', async () => {
    const { harness, analytics, logFile, showItemInFolder } = setup();
    harness.send('analyticsRecord', { caller: 'window' }, [{ kind: 'view', name: 'note' }]);
    expect(analytics.recordPage).toHaveBeenCalledWith([{ kind: 'view', name: 'note' }]);

    harness.send('analyticsLog', { caller: 'window' }, 'error', 123);
    expect(logFile.write).not.toHaveBeenCalled();
    harness.send('analyticsLog', { caller: 'window' }, 'error', 'boom');
    harness.send('analyticsLog', { caller: 'window' }, 'info', 'note');
    expect(logFile.write).toHaveBeenNthCalledWith(1, 'error', 'page', 'boom');
    expect(logFile.write).toHaveBeenNthCalledWith(2, 'warn', 'page', 'note');

    await harness.invoke('analyticsShowLogFile', { caller: 'window' });
    expect(logFile.flushed).toHaveBeenCalledOnce();
    expect(showItemInFolder).toHaveBeenCalledWith('/tmp/penmoss.log');

    await harness.invoke('analyticsReportLogs', { caller: 'window' }, [
      'Secret Note',
      42,
      'x'.repeat(301),
    ]);
    expect(logFile.report).toHaveBeenCalledWith(analytics.limits, ['Secret Note']);

    await harness.invoke('analyticsStatus', { caller: 'window' });
    await harness.invoke('analyticsResetId', { caller: 'main' });
    await harness.invoke('analyticsForget', { caller: 'main' });
    await harness.invoke('analyticsPage', { caller: 'window' }, { limit: 10 });
    await harness.invoke('analyticsPreview', { caller: 'window' }, null);
    await harness.invoke('analyticsSetLimits', { caller: 'main' }, null);
    expect(analytics.resetId).toHaveBeenCalledOnce();
    expect(analytics.forget).toHaveBeenCalledOnce();
    expect(analytics.preview).toHaveBeenCalledWith(null);
    expect(analytics.setLimits).toHaveBeenCalledWith(null);
  });
});
