import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Write a checked-in contract or generated fixture when `PENMOSS_WRITE_CONTRACTS`
 * is enabled (any value other than unset, `""`, `"0"`, or `"false"`).
 *
 * Accepts a string (written as-is) or a JSON-serializable value (written with
 * 2-space indentation and a trailing newline). Creates parent directories when
 * needed and returns whether the file was written.
 */
export function writeContract(file: string | URL, content: unknown): boolean {
  const flag = process.env['PENMOSS_WRITE_CONTRACTS'];
  if (!flag || flag === '0' || flag === 'false') return false;
  const path = file instanceof URL ? fileURLToPath(file) : file;
  mkdirSync(dirname(path), { recursive: true });
  const text = typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`;
  writeFileSync(path, text);
  return true;
}
