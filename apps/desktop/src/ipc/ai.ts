/**
 * AI Descriptions' IPC (PEN-161): any main or note window reads the providers' status and asks for
 * a description; saving and removing the Anthropic key are Settings', in the main window, after a
 * key press or click. The key is never sent back. Every argument is checked here.
 */
import type { AiProviders } from '../ai-provider';
import type { IpcHandlers } from '../ipc';

export interface AiIpcDeps {
  readonly aiProviders: Pick<
    AiProviders,
    'status' | 'saveKey' | 'removeKey' | 'markAsked' | 'test' | 'describe'
  >;
}

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;

export function registerAiIpc(ipc: IpcHandlers, deps: AiIpcDeps): void {
  ipc.handle('aiStatus', () => deps.aiProviders.status());
  ipc.handle('aiSaveKey', (_call, key) => {
    const value = text(key, 400);
    return value === null
      ? { ok: false as const, message: 'That doesn’t look like an API key.' }
      : deps.aiProviders.saveKey(value);
  });
  ipc.handle('aiRemoveKey', () => deps.aiProviders.removeKey());
  ipc.handle('aiAsked', () => deps.aiProviders.markAsked());
  ipc.handle('aiTest', (_call, provider) => deps.aiProviders.test(text(provider, 40) ?? ''));
  ipc.handle('aiDescribe', (_call, provider, model, prompt) => {
    const id = text(provider, 40);
    const name = text(model, 80);
    const body = text(prompt, 200_000);
    if (id === null || name === null || body === null) {
      return { ok: false as const, code: 'failed', message: 'The request was not valid.' };
    }
    return deps.aiProviders.describe(id, name, body);
  });
}
