import { ITEM_ID, type Checker } from './checker';
import type { SettingManifest } from './types';

export function parseSettings(check: Checker, root: Record<string, unknown>): SettingManifest[] {
  const settings: SettingManifest[] = [];
  check.array(root, 'settings').forEach((value, i) => {
    const field = `settings[${i}]`;
    const record = check.object(value, field);
    if (!record) return;
    const id = check.string(record, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as date-format',
    });
    const title = check.title(record, 'title', field, 40);
    const help = check.string(record, 'help', field, { optional: true, max: 200 });
    const words = { ...(help ? { help } : {}) };
    if (record['type'] === 'toggle') {
      if (typeof record['default'] !== 'boolean')
        check.fail(`${field}.default`, 'must be true or false');
      else if (id && title)
        settings.push({ id, title, ...words, type: 'toggle', default: record['default'] });
      return;
    }
    if (record['type'] !== 'select') {
      check.fail(`${field}.type`, 'must be select or toggle');
      return;
    }
    const options: { id: string; title: string }[] = [];
    const list = check.array(record, 'options');
    if (list.length < 2 || list.length > 12)
      check.fail(`${field}.options`, 'must hold 2 to 12 options');
    list.forEach((each, o) => {
      const at = `${field}.options[${o}]`;
      const option = check.object(each, at);
      if (!option) return;
      const optionId = check.string(option, 'id', at, {
        max: 40,
        pattern: ITEM_ID,
        patternText: 'must be lower case, such as iso',
      });
      const optionTitle = check.title(option, 'title', at, 40);
      if (optionId && optionTitle) options.push({ id: optionId, title: optionTitle });
    });
    check.unique(
      options.map((o) => o.id),
      `${field}.options`,
    );
    const fallback = record['default'];
    if (typeof fallback !== 'string' || !options.some((o) => o.id === fallback)) {
      check.fail(`${field}.default`, 'must be the id of one of its options');
      return;
    }
    if (id && title && options.length >= 2)
      settings.push({ id, title, ...words, type: 'select', options, default: fallback });
  });
  check.unique(
    settings.map((s) => s.id),
    'settings',
  );
  return settings;
}
