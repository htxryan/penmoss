/** What the graph's page and its layout worker say to each other (`worker-layout.ts`). */
import type { GraphTuning } from '@penmoss/core/graph-tuning';
import type { GraphData } from './model';

export type ToLayout =
  | {
      readonly type: 'start';
      readonly data: GraphData;
      readonly centre: string | null;
      readonly previous: ReadonlyArray<readonly [string, { x: number; y: number }]>;
      readonly tuning: GraphTuning;
    }
  /** A node held where the pointer is (null: let go). */
  | { readonly type: 'pin'; readonly index: number; readonly at: { x: number; y: number } | null }
  | { readonly type: 'reheat'; readonly alpha: number };

/** Every node's position after a step, `x0 y0 x1 y1 …` in node order, and the layout's alpha. */
export interface FromLayout {
  readonly type: 'positions';
  readonly xy: Float64Array;
  readonly alpha: number;
}
