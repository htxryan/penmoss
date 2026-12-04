/**
 * A view's rows as text (PEN-269, Results…): a Markdown table for Copy as Table, which pastes
 * into a note as a table, and CSV for Export CSV….
 */
import { type Value, toText } from './expr/values';
import type { QueryResult } from './query';

/** A value as a cell shows it: numbers with at most two decimals, a list joined. */
export function displayText(value: Value): string {
  if (typeof value === 'number' && !Number.isInteger(value)) {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return toText(value);
}

/** A cell as text: a row's name is its note's title. */
function cellText(
  id: string,
  value: Value,
  fileId: string,
  titleOf: (id: string) => string,
): string {
  if (id === 'file.name' || id === 'file.basename') return titleOf(fileId);
  return displayText(value);
}

function grid(result: QueryResult, titleOf: (id: string) => string): string[][] {
  const head = result.columns.map((column) => column.label);
  const rows = result.rows.map((row) =>
    result.columns.map((column) =>
      cellText(column.id, row.values[column.id] ?? null, row.file.id, titleOf),
    ),
  );
  return [head, ...rows];
}

/** The rows as a Markdown table. */
export function tableText(result: QueryResult, titleOf: (id: string) => string): string {
  const [head, ...rows] = grid(result, titleOf);
  const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const line = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [line(head!), line(head!.map(() => '---')), ...rows.map(line)].join('\n');
}

/** The rows as CSV (RFC 4180): a field with a comma, quote or line break is quoted. */
export function csvOf(result: QueryResult, titleOf: (id: string) => string): string {
  const field = (text: string) => (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
  // A spreadsheet reads a field starting with = + - @ as a formula: a quote keeps it text.
  const safe = (text: string) => (/^[=+\-@]/.test(text) ? `'${text}` : text);
  return `${grid(result, titleOf)
    .map((cells) => cells.map((text) => field(safe(text))).join(','))
    .join('\r\n')}\r\n`;
}
