/** A window's page gives back what a sync or a big screen leaves (A2061), when nobody uses it. */
import { giveBackMemory, UNTOUCHED_MS, type Collect } from './give-back';

const KB_PER_MB = 1000;

export function giveBackPageMemory(): void {
  const collect = (globalThis as { gc?: Collect }).gc;
  if (!collect) return;
  let touched = 0;
  const touch = () => (touched = performance.now());
  for (const event of ['keydown', 'pointerdown', 'pointermove', 'wheel']) {
    window.addEventListener(event, touch, { capture: true, passive: true });
  }
  giveBackMemory({
    held: () => process.getHeapStatistics().totalHeapSize / KB_PER_MB,
    collect: () => collect({ type: 'major', execution: 'async' }),
    quiet: () => document.hidden || performance.now() - touched > UNTOUCHED_MS,
  });
}
