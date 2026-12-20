/**
 * The logs a bug report attaches (PEN-137, Logs in Send Feedback): the newest lines from the last
 * `report.hours` (no more than the logs keep), at most `report.lines` lines and `report.kb` KB,
 * after scrub #2; written into the issue as a collapsed "Anonymised Logs" block in a fence no
 * line can close, and cut from the oldest line so the body stays inside
 * 60,000 characters, inside GitHub's 65,536 limit on an issue's body.
 */
import { fitLogLines, INTAKE_BODY_LIMIT, LIMIT_KB, logBlock } from '@penmoss/core/feedback';
import { formatBytes } from '@penmoss/core/words';
import { reportHours, type Limits } from './limits';

export { fitLogLines, INTAKE_BODY_LIMIT, logBlock };

/** A log line starts with its ISO time: `2026-11-19T11:54:16.525Z info main …`. */
export function lineTime(line: string): number | null {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)\s/.exec(line);
  if (!match) return null;
  const time = Date.parse(match[1]!);
  return Number.isNaN(time) ? null : time;
}

/**
 * The lines to attach from `lines` (oldest first): those from the last hours the limits allow,
 * then the newest that fit the line and byte limits. A line without a time belongs to the line
 * before it (a stack's continuation).
 */
export function reportLines(lines: readonly string[], limits: Limits, now: number): string[] {
  const since = now - reportHours(limits) * 3_600_000;
  const maxLines = limits['report.lines'];
  const maxBytes = limits['report.kb'] * LIMIT_KB;
  const encoder = new TextEncoder();
  const kept: string[] = [];
  let bytes = 0;
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]!;
    if (line === '') continue;
    const time = lineTime(line);
    if (time !== null && time < since) break;
    const size = encoder.encode(line).length + 1;
    if (kept.length >= maxLines || bytes + size > maxBytes) break;
    kept.push(line);
    bytes += size;
  }
  // Continuation lines whose own line was left out (too old, or past a limit) go with it.
  if (kept.some((each) => lineTime(each) !== null)) {
    while (kept.length > 0 && lineTime(kept.at(-1)!) === null) kept.pop();
  }
  return kept.reverse();
}

/** The byte size of the attached text, as the form writes it. */
export function textBytes(lines: readonly string[]): number {
  return new TextEncoder().encode(lines.join('\n')).length;
}

/** "9.6 KB": the size the form's summary shows, as every size is written (`formatBytes`). */
export const formatReportSize: (bytes: number) => string = formatBytes;
