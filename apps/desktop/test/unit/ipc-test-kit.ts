import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { IpcHandlers } from '../../src/ipc';
import {
  INVOKE,
  SEND,
  type Caller,
  type InvokeName,
  type InvokeResult,
  type SendName,
} from '../../src/ipc-contract';

type RawHandler = (event: unknown, ...args: unknown[]) => unknown;
type RawListener = (event: unknown, ...args: unknown[]) => void;

/** Fake event carrying a logical caller rank for contract and IPC unit tests. */
export function fakeEvent(
  caller: Caller | 'elsewhere' = 'main',
  extra: Record<string, unknown> = {},
): IpcMainInvokeEvent & IpcMainEvent {
  return { caller, ...extra } as unknown as IpcMainInvokeEvent & IpcMainEvent;
}

/** Main's caller hierarchy: `main ⊂ window ⊂ app`, with `mac` standing for Mac-behaved windows. */
function allowsCaller(wanted: Caller, event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  const caller = (event as unknown as { caller?: Caller | 'elsewhere' }).caller;
  if (!caller || caller === 'elsewhere') return false;
  if (wanted === 'mac') return caller === 'mac' || caller === 'main';
  const rank: Record<Caller, number> = { app: 0, window: 1, main: 2, mac: 1 };
  return rank[caller] >= rank[wanted];
}

export interface FakeIpcHarness {
  readonly ipc: IpcHandlers;
  readonly raw: Pick<IpcMain, 'handle' | 'on'>;
  readonly handles: Map<string, RawHandler>;
  readonly sends: Map<string, RawListener>;
  readonly duplicateHandles: string[];
  readonly duplicateSends: string[];
  invoke<K extends InvokeName>(
    name: K,
    options: {
      readonly caller?: Caller | 'elsewhere';
      readonly gesture?: boolean;
      readonly event?: IpcMainInvokeEvent;
    },
    ...args: unknown[]
  ): Promise<InvokeResult<K>>;
  send<K extends SendName>(
    name: K,
    options: {
      readonly caller?: Caller | 'elsewhere';
      readonly event?: IpcMainEvent;
    },
    ...args: unknown[]
  ): void;
}

/** Creates an in-memory `IpcHandlers` harness that enforces the real contract rules. */
export function createIpcHarness(
  allows: (wanted: Caller, event: IpcMainEvent | IpcMainInvokeEvent) => boolean = allowsCaller,
): FakeIpcHarness {
  const handles = new Map<string, RawHandler>();
  const sends = new Map<string, RawListener>();
  const duplicateHandles: string[] = [];
  const duplicateSends: string[] = [];

  const raw = {
    handle: (channel: string, fn: RawHandler) => {
      if (handles.has(channel)) duplicateHandles.push(channel);
      handles.set(channel, fn);
    },
    on: (channel: string, fn: RawListener) => {
      if (sends.has(channel)) duplicateSends.push(channel);
      sends.set(channel, fn);
    },
  } as unknown as Pick<IpcMain, 'handle' | 'on'>;

  const ipc = new IpcHandlers(raw, allows);

  return {
    ipc,
    raw,
    handles,
    sends,
    duplicateHandles,
    duplicateSends,
    async invoke<K extends InvokeName>(
      name: K,
      options: {
        readonly caller?: Caller | 'elsewhere';
        readonly gesture?: boolean;
        readonly event?: IpcMainInvokeEvent;
      } = {},
      ...args: unknown[]
    ): Promise<InvokeResult<K>> {
      const rule = INVOKE[name];
      const handler = handles.get(rule.channel);
      if (!handler) throw new Error(`no handler registered for invoke '${name}'`);
      const event = options.event ?? fakeEvent(options.caller ?? 'main');
      const hasGesture = 'gesture' in rule;
      const payload = hasGesture ? [options.gesture ?? true, ...args] : args;
      return (await handler(event, ...payload)) as InvokeResult<K>;
    },
    send<K extends SendName>(
      name: K,
      options: {
        readonly caller?: Caller | 'elsewhere';
        readonly event?: IpcMainEvent;
      } = {},
      ...args: unknown[]
    ): void {
      const rule = SEND[name];
      const listener = sends.get(rule.channel);
      if (!listener) throw new Error(`no listener registered for send '${name}'`);
      const event = options.event ?? fakeEvent(options.caller ?? 'main');
      listener(event, ...args);
    },
  };
}
