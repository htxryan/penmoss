/** The main process gives back what a sync leaves (A2061), and its pages are able to. */
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { app } from 'electron';
import { giveBackMemory, type Collect } from './give-back';

const MB = 1_000_000;

/** Before Electron is ready: a page's V8 takes its flags as its process starts. */
export function letPagesCollect(): void {
  app.commandLine.appendSwitch('js-flags', '--expose-gc');
}

export function giveBackMainMemory(): void {
  // Only a context made after the flag is set has `gc`.
  setFlagsFromString('--expose-gc');
  const collect = runInNewContext('gc') as Collect;
  giveBackMemory({
    held: () => {
      const { heapTotal, external } = process.memoryUsage();
      return (heapTotal + external) / MB;
    },
    collect: () => collect({ type: 'major', execution: 'async' }),
  });
}
