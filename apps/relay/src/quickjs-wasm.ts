/**
 * QuickJS's WebAssembly for plug-ins' tools (PEN-296 T5), imported as a compiled module: a Worker
 * can't compile WebAssembly from bytes, so QuickJS is handed it before any tool runs.
 */
import { useQuickJSWasm } from '@penmoss/plugins/agent';
import quickjsWasm from '@jitl/quickjs-wasmfile-release-sync/wasm';

useQuickJSWasm(quickjsWasm);
