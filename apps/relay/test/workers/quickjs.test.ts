import { describe, expect, it } from 'vitest';
import { runCodeTool } from '@penmoss/plugins/agent';
import '../../src/quickjs-wasm';

// PEN-296 T5: plug-ins' tools run in QuickJS inside the relay's Worker, where WebAssembly can't
// be compiled from bytes: its build for workerd imports the module ready made.
describe('plug-in tools in the Worker', () => {
  it('runs a tool’s module in QuickJS', async () => {
    const answer = await runCodeTool({
      path: 'count.js',
      files: new Map([['count.js', 'export default ({ source }) => `${source.length} letters`;']]),
      input: { source: 'HELLO' },
    });
    expect(answer).toEqual({ text: '5 letters', value: '5 letters' });
  });
});
