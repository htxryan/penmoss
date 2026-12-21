/** Shared D1 event insert helper used by the ingest Worker and D1 test fixtures. */
import type { AnalyticsEvent } from '../events';
import { dayOf } from './day';
import type { D1PreparedStatementLike } from './types';

const INSERT_EVENT = `INSERT OR IGNORE INTO events
  (received_at, day, install, session, seq, at, client, actor, version, channel, os, os_version,
   size_class, kind, name, props)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`;

/** One event's INSERT OR IGNORE, received at `now`. */
export function insertEvent<S extends D1PreparedStatementLike = D1PreparedStatementLike>(
  db: { prepare(query: string): { bind(...values: unknown[]): S } },
  install: string,
  event: AnalyticsEvent,
  now: number,
): S {
  // An event's day is its own, never later than when it arrived (a clock set ahead).
  const day = dayOf(Math.min(event.at, now));
  return db
    .prepare(INSERT_EVENT)
    .bind(
      now,
      day,
      install,
      event.session,
      event.seq,
      event.at,
      event.client,
      event.actor,
      event.version,
      event.channel,
      event.os,
      event.osVersion,
      event.sizeClass ?? null,
      event.kind,
      event.name,
      JSON.stringify(event.props),
    );
}
