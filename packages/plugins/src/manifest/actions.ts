import { ACTION_SCOPES, type ActionScope } from '@penmoss/core/plugin-api';
import { ITEM_ID, KEY, type Checker } from './checker';
import type { ActionManifest } from './types';

export function parseActions(check: Checker, root: Record<string, unknown>): ActionManifest[] {
  const actions: ActionManifest[] = [];
  check.array(root, 'actions').forEach((value, i) => {
    const field = `actions[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as sort-rows',
    });
    const title = check.title(record, 'title', field, 60);
    const scope = record['scope'];
    if (!(ACTION_SCOPES as readonly unknown[]).includes(scope)) {
      check.fail(`${field}.scope`, `must be one of ${ACTION_SCOPES.join(', ')}`);
    }
    const keywords = check.strings(record['keywords'], `${field}.keywords`);
    const key = check.string(record, 'key', field, {
      optional: true,
      max: 40,
      pattern: KEY,
      patternText: 'must be keys such as Mod-Shift-ArrowUp',
    });
    if (id && title && (ACTION_SCOPES as readonly unknown[]).includes(scope))
      actions.push({
        id,
        title,
        scope: scope as ActionScope,
        ...(keywords ? { keywords } : {}),
        ...(key ? { key } : {}),
      });
  });
  check.unique(
    actions.map((a) => a.id),
    'actions',
  );
  return actions;
}
