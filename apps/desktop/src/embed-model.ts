/**
 * The Semantic Search model's own process (A2060): EmbeddingGemma on onnxruntime-web's threaded
 * WASM from `dist/ort` (in app.asar), for whoever holds the other end of the port it is given (the
 * app's embedding service, or `penmoss mcp`). When that end closes, or its process ends, this one
 * does, and all the model's memory with it.
 */
import { join } from 'node:path';
import { serveModel } from '@penmoss/embed';
import { modelPort } from './model-port';

process.parentPort.once('message', ({ ports: [given] }) => {
  if (!given) process.exit(1);
  const port = modelPort(given);
  port.onClose(() => process.exit(0));
  serveModel(port, { wasmPaths: join(__dirname, 'ort') });
});
