/**
 * A page's folder's IPC (PEN-334, PEN-333): the window that opens a page's folder keeps it in
 * step; Open In… and Launch Claude Code need a click (the contract's gesture rule).
 */
import {
  closePageFolder,
  launchClaudeCode,
  openPageFolder,
  openPageFolderIn,
  pageFolderApps,
  TERMINALS,
  writePageFolder,
  type PageFolderChange,
  type TerminalId,
} from '../page-folders';
import type { IpcHandlers } from '../ipc';

/** The biggest page sent: its files' bytes together. */
const MAX_BYTES = 100 * 1024 * 1024;

/** A page's files as a window sent them: [path, bytes or null] pairs, within the limit. */
function changes(value: unknown): PageFolderChange[] {
  if (!Array.isArray(value)) return [];
  let total = 0;
  const out: PageFolderChange[] = [];
  for (const each of value) {
    if (!Array.isArray(each) || typeof each[0] !== 'string') continue;
    const bytes: unknown = each[1];
    if (bytes !== null && !(bytes instanceof Uint8Array)) continue;
    total += bytes?.length ?? 0;
    if (total > MAX_BYTES) break;
    out.push([each[0], bytes]);
  }
  return out;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

export function registerPageFolderIpc(ipc: IpcHandlers): void {
  ipc.handle('pageFolderOpen', (call, key, title, files) =>
    openPageFolder(call.event.sender, text(key), text(title).slice(0, 200), changes(files)),
  );
  ipc.handle('pageFolderWrite', (call, key, files) =>
    writePageFolder(call.event.sender, text(key), changes(files)),
  );
  ipc.handle('pageFolderClose', (call, key) => {
    closePageFolder(call.event.sender, text(key));
    return true;
  });
  ipc.handle('pageFolderApps', () => pageFolderApps());
  ipc.handle('pageFolderOpenIn', (call, key, using, entry) =>
    using === 'finder' || using === 'vscode' || using === 'textedit'
      ? openPageFolderIn(call.event.sender, text(key), using, text(entry))
      : false,
  );
  ipc.handle('pageFolderLaunch', (call, key, terminal, context) => {
    const known = TERMINALS.find((each) => each.id === terminal)?.id;
    return known
      ? launchClaudeCode(call.event.sender, text(key), known as TerminalId, text(context))
      : false;
  });
}
