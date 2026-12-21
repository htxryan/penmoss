import type { Checker } from './checker';
import type { TemplatesManifest } from './types';

export function parseTemplates(
  check: Checker,
  root: Record<string, unknown>,
): TemplatesManifest | undefined {
  if (root['templates'] === undefined) return undefined;
  const record = check.object(root['templates'], 'templates');
  if (!record) return undefined;
  const value = record['fill'];
  if (value !== undefined && typeof value !== 'boolean')
    check.fail('templates.fill', 'must be true or false');
  const fill = value === true;
  const unknown = Object.keys(record).filter((key) => key !== 'fill');
  if (unknown.length > 0) check.fail('templates', `has no ${unknown.join(', ')}`);
  if (!fill) {
    check.fail('templates', 'must turn on fill');
    return undefined;
  }
  return { fill };
}
