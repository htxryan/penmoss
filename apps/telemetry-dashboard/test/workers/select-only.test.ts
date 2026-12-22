/**
 * The dashboard only reads (PEN-137, AC34): each named query it can run is one SELECT, and
 * `runQuery` prepares only those. ESLint keeps the dashboard's source free of SQL and of prepares
 * of its own (eslint.config.js). The ingest Worker's batch and forget are the only writes to D1.
 */
import { env } from 'cloudflare:workers';
import { NAMED_QUERIES, QUERY_NAMES, runQuery } from '@penmoss/analytics/d1/queries';
import { describe, expect, it, vi } from 'vitest';

/** Every statement keyword that writes, changes the schema or the connection. */
const WRITES =
  /\b(INSERT|UPDATE|DELETE|REPLACE|UPSERT|MERGE|CREATE|DROP|ALTER|TRUNCATE|PRAGMA|ATTACH|DETACH|VACUUM|REINDEX|ANALYZE|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/;

const sql = (text: string) => text.replace(/--.*$/gm, '').trim();

describe('the named queries it runs', () => {
  it.each(QUERY_NAMES)('%s is one SELECT', (name) => {
    const text = sql(NAMED_QUERIES[name]);
    expect(text).toMatch(/^(WITH|SELECT)\b/);
    expect(text.toUpperCase()).not.toMatch(WRITES);
    expect(text.indexOf(';')).toBe(text.length - 1);
  });

  it.each(QUERY_NAMES)('%s is all runQuery prepares for it', async (name) => {
    const prepare = vi.fn((sql: string) => env.DB.prepare(sql));
    await runQuery({ prepare } as unknown as typeof env.DB, name, {
      days: 7,
      client: '',
      actor: '',
      channel: '',
      version: '',
      today: '2026-11-19',
    });
    expect(prepare.mock.calls).toEqual([[NAMED_QUERIES[name]]]);
  });
});
