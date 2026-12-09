// A `.wasm` file a Worker imports: its module, compiled (PEN-296 T5).
declare module '@jitl/quickjs-wasmfile-release-sync/wasm' {
  const module: WebAssembly.Module;
  export default module;
}
