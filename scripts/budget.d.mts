// Types for scripts/budget.mjs, which every wall-clock budget reports through (PEN-402).
export declare function budget(
  name: string,
  value: number,
  limit: number | null,
  options?: { readonly unit?: string },
): number;
export declare function median(samples: readonly number[]): number;
export declare function p95(samples: readonly number[]): number;
