/**
 * A plugin's code tools run in QuickJS (PEN-296 T5, P7): a JavaScript engine compiled to
 * WebAssembly, inside the MCP server's process but sealed off from it. The tool's module sees no
 * file system, no network, no timers and nothing of the host's: only the input it is given (the
 * item's text files, its other files' paths and the agent's arguments) and the plugin's own
 * modules to import. It stops after 2 seconds and at 64 MB, and says so.
 *
 * A tool's module default-exports a function of that input, returning (or resolving to) the text
 * for the agent, or any JSON value, which the agent gets as JSON.
 */
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  shouldInterruptAfterDeadline,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';

/** How long and how much a code tool may take (P7). */
export interface CodeLimits {
  readonly timeMs: number;
  readonly memoryBytes: number;
}

const CODE_LIMITS: CodeLimits = { timeMs: 2_000, memoryBytes: 64 * 1024 * 1024 };

/** What a run gives the agent, or why it stopped. */
export type CodeAnswer =
  | { readonly text: string; readonly value: unknown }
  /** `engine`: QuickJS itself couldn't load here, so the tool never ran (PEN-335). */
  | { readonly error: string; readonly engine?: true };

let engine: Promise<QuickJSWASMModule> | null = null;
let compiled: WebAssembly.Module | null = null;

/**
 * QuickJS's WebAssembly, compiled already: where WebAssembly can't be compiled from bytes (a
 * Cloudflare Worker, which imports `@jitl/quickjs-wasmfile-release-sync/wasm` as a module).
 * Before the first tool runs.
 */
export function useQuickJSWasm(module: WebAssembly.Module): void {
  compiled = module;
}

/** QuickJS, loaded once per process. */
function quickjs(): Promise<QuickJSWASMModule> {
  engine ??= newQuickJSWASMModuleFromVariant(
    compiled ? newVariant(variant, { wasmModule: compiled }) : variant,
  );
  return engine;
}

/** The plugin's own module at a path, as `import` asks for it, relative to the importer. */
function resolvePath(importer: string, wanted: string): string {
  if (!wanted.startsWith('.')) return wanted;
  const parts = importer.split('/').slice(0, -1);
  for (const part of wanted.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/** Why the engine stopped, in words for an agent. */
function stopped(error: unknown, limits: CodeLimits, deadline: number): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : String(error);
  if (/interrupted/i.test(message) || Date.now() >= deadline) {
    return `it ran out of time (${limits.timeMs / 1000} s)`;
  }
  if (/out of memory|memory/i.test(message)) {
    return `it ran out of memory (${Math.round(limits.memoryBytes / 1024 / 1024)} MB)`;
  }
  if (/stack overflow/i.test(message)) return 'it recursed too deeply';
  return `it failed: ${message.slice(0, 500)}`;
}

/** Settles a promise inside the context, running its jobs until the deadline. */
async function settle(
  vm: QuickJSContext,
  handle: QuickJSHandle,
  deadline: number,
): Promise<QuickJSHandle> {
  if (vm.typeof(handle) !== 'object') return handle;
  const state = vm.getPromiseState(handle);
  if (state.type === 'fulfilled') {
    if (state.notAPromise) return handle;
    handle.dispose();
    return state.value;
  }
  if (state.type === 'rejected') {
    handle.dispose();
    const reason = vm.dump(state.error) as unknown;
    state.error.dispose();
    throw reason instanceof Error ? reason : new Error(JSON.stringify(reason));
  }
  const resolved = vm.resolvePromise(handle);
  handle.dispose();
  for (;;) {
    const jobs = vm.runtime.executePendingJobs();
    if (jobs.error) {
      const reason = vm.dump(jobs.error) as unknown;
      jobs.error.dispose();
      throw reason;
    }
    // A job may settle it; anything still pending waits on nothing that can come (no timers).
    const raced = await Promise.race([resolved, Promise.resolve(null)]);
    if (raced) {
      if (raced.error) {
        const reason = vm.dump(raced.error) as unknown;
        raced.error.dispose();
        throw reason;
      }
      return raced.value;
    }
    if (!vm.runtime.hasPendingJob()) {
      throw new Error('it never answered: its promise waits on nothing');
    }
    if (Date.now() >= deadline) throw new Error('interrupted');
  }
}

/**
 * Runs `path`, one of the plugin's modules (`files` holds them all, by path), calling its default
 * export with `input`.
 */
export async function runCodeTool(options: {
  readonly path: string;
  readonly files: ReadonlyMap<string, string>;
  readonly input: unknown;
  readonly limits?: CodeLimits;
}): Promise<CodeAnswer> {
  const limits = options.limits ?? CODE_LIMITS;
  const source = options.files.get(options.path);
  if (source === undefined) return { error: `the plugin has no file ${options.path}` };
  let module: QuickJSWASMModule;
  try {
    module = await quickjs();
  } catch (error) {
    // Its WebAssembly missing from a bundle (PEN-335): load it again next time, not this failure.
    engine = null;
    return {
      error: `the plugin engine couldn’t load here: ${error instanceof Error ? error.message : String(error)}`,
      engine: true,
    };
  }
  const runtime = module.newRuntime();
  const deadline = Date.now() + limits.timeMs;
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(1024 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline));
  runtime.setModuleLoader(
    (name) => {
      const found = options.files.get(name);
      if (found === undefined) throw new Error(`no module ${name} in the plugin`);
      return found;
    },
    (importer, wanted) => resolvePath(importer, wanted),
  );
  const vm = runtime.newContext();
  try {
    const evaluated = vm.evalCode(source, options.path, { type: 'module' });
    if (evaluated.error) {
      const reason = vm.dump(evaluated.error) as unknown;
      evaluated.error.dispose();
      return { error: stopped(reason, limits, deadline) };
    }
    const exports = await settle(vm, evaluated.value, deadline);
    const run = vm.getProp(exports, 'default');
    exports.dispose();
    if (vm.typeof(run) !== 'function') {
      run.dispose();
      return { error: `${options.path} has no default export to call` };
    }
    const input = vm.evalCode(`(${JSON.stringify(options.input)})`);
    if (input.error) {
      input.error.dispose();
      run.dispose();
      return { error: 'its input could not be given to it' };
    }
    const called = vm.callFunction(run, vm.undefined, input.value);
    input.value.dispose();
    run.dispose();
    if (called.error) {
      const reason = vm.dump(called.error) as unknown;
      called.error.dispose();
      return { error: stopped(reason, limits, deadline) };
    }
    const value = await settle(vm, called.value, deadline);
    const answer = vm.dump(value) as unknown;
    value.dispose();
    return {
      text: typeof answer === 'string' ? answer : JSON.stringify(answer ?? null),
      value: answer ?? null,
    };
  } catch (error) {
    return { error: stopped(error, limits, deadline) };
  } finally {
    try {
      vm.dispose();
      runtime.dispose();
    } catch {
      // A run stopped mid-way may leave handles: the runtime goes with the process's next GC.
    }
  }
}
