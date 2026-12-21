/**
 * Structural D1 database interface shared by `@penmoss/analytics/d1/*`, `apps/telemetry`, and
 * `apps/telemetry-dashboard` so `@penmoss/analytics` stays independent of Cloudflare runtime globals.
 */

interface D1ResultLike<Row = Record<string, unknown>> {
  readonly results: Row[];
  readonly meta: { readonly changes?: number };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[],
  ): Promise<D1ResultLike<T>[]>;
}
