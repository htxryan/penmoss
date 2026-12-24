/**
 * Search by meaning's IPC (T76): main and note windows search; the switch is the main window's,
 * after a click or key press (A1158). The page's notes and options are checked first.
 */
import { parseSearchOptions, parseServiceNotes, type EmbeddingService } from '../embedding-service';
import type { IpcHandlers } from '../ipc';
import type { SettingRecorder } from '../setting-events';

export interface MeaningIpcDeps {
  readonly meaning: Pick<
    EmbeddingService,
    'status' | 'update' | 'close' | 'search' | 'wake' | 'setEnabled' | 'removeModel' | 'removeIndex'
  > | null;
  readonly recordSetting: SettingRecorder;
}

export function registerMeaningIpc(ipc: IpcHandlers, deps: MeaningIpcDeps): void {
  ipc.handle('meaningStatus', () => deps.meaning?.status() ?? null);
  ipc.handle('meaningUpdate', (_call, notebookId, notes) => {
    const parsed = parseServiceNotes(notes);
    if (typeof notebookId !== 'string' || !parsed) return [];
    return deps.meaning?.update(notebookId, parsed) ?? [];
  });
  ipc.handle('meaningClose', async (_call, notebookId) => {
    if (typeof notebookId === 'string') await deps.meaning?.close(notebookId);
  });
  ipc.handle('meaningSearch', (_call, notebookId, query, options) => {
    const parsed = parseSearchOptions(options);
    if (typeof notebookId !== 'string') return null;
    if (typeof query !== 'string' || query.length > 2_000 || !parsed) return null;
    return deps.meaning?.search(notebookId, query, parsed) ?? null;
  });
  ipc.handle('meaningWake', () => deps.meaning?.wake());
  ipc.handle('meaningSetEnabled', async (_call, on) => {
    if (typeof on !== 'boolean' || !deps.meaning) return null;
    const status = await deps.meaning.setEnabled(on);
    // Recorded once written (PEN-175); a write that failed has thrown and records nothing.
    deps.recordSetting('meaning.enabled', on);
    return status;
  });
  ipc.handle('meaningRemoveModel', () => deps.meaning?.removeModel() ?? null);
  ipc.handle('meaningRemoveIndex', () => deps.meaning?.removeIndex() ?? null);
}
