import { SUGGEST_TRIGGERS, type SuggestTrigger } from '@penmoss/core/plugin-api';
import { ITEM_ID, type Checker } from './checker';
import type { SuggesterManifest } from './types';

export function parseSuggesters(
  check: Checker,
  root: Record<string, unknown>,
): SuggesterManifest[] {
  const suggesters: SuggesterManifest[] = [];
  check.array(root, 'suggesters').forEach((value, i) => {
    const field = `suggesters[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as dates',
    });
    const title = check.title(record, 'title', field, 24);
    const trigger = record['trigger'];
    if (!(SUGGEST_TRIGGERS as readonly unknown[]).includes(trigger)) {
      check.fail(`${field}.trigger`, `must be one of ${SUGGEST_TRIGGERS.join(' ')}`);
    }
    if (id && title && (SUGGEST_TRIGGERS as readonly unknown[]).includes(trigger))
      suggesters.push({ id, title, trigger: trigger as SuggestTrigger });
  });
  check.unique(
    suggesters.map((s) => s.id),
    'suggesters',
  );
  return suggesters;
}
