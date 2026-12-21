import type { Checker } from './checker';
import { KIND_ICONS, type BaseViewManifest, type BaseViewOption, type KindIcon } from './types';

/** A base layout's type, as `.base` files name a plugin's view; not one of Penmoss's own. */
const BASE_VIEW_TYPE = /^[a-z][a-z0-9-]{1,39}$/;
const CORE_LAYOUTS = new Set(['table', 'kanban', 'cards', 'list']);
/** A base layout option's key: a view key, not one Penmoss or Obsidian gives a meaning to. */
const OPTION_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const VIEW_KEYS = new Set([
  'type',
  'name',
  'filters',
  'order',
  'sort',
  'groupBy',
  'groupOrder',
  'summaries',
  'limit',
  'id',
]);
const OPTION_TYPES = ['property', 'number', 'text', 'toggle', 'choice'] as const;

export function parseBaseViews(check: Checker, root: Record<string, unknown>): BaseViewManifest[] {
  const baseViews: BaseViewManifest[] = [];
  check.array(root, 'baseViews').forEach((value, i) => {
    const field = `baseViews[${i}]`;
    const view = check.object(value, field);
    if (!view) return;
    const type = check.string(view, 'type', field, {
      max: 40,
      pattern: BASE_VIEW_TYPE,
      patternText: 'must be lower case, such as map',
    });
    if (type && CORE_LAYOUTS.has(type)) {
      check.fail(`${field}.type`, `is one of Penmoss’s own layouts (${type})`);
    }
    const viewName = check.title(view, 'name', field, 24);
    const icon = view['icon'];
    if (!(KIND_ICONS as readonly unknown[]).includes(icon)) {
      check.fail(`${field}.icon`, `must be one of the app's icons: ${KIND_ICONS.join(', ')}`);
    }
    const entry = check.file(view, 'entry', field);
    const options: BaseViewOption[] = [];
    const list = view['options'] === undefined ? [] : check.array(view, 'options');
    if (list.length > 12) check.fail(`${field}.options`, 'must hold at most 12 options');
    list.forEach((each, o) => {
      const at = `${field}.options[${o}]`;
      const option = check.object(each, at);
      if (!option) return;
      const key = check.string(option, 'key', at, {
        max: 40,
        pattern: OPTION_KEY,
        patternText: 'must be a view key such as coordinates',
      });
      if (key && VIEW_KEYS.has(key)) check.fail(`${at}.key`, `is a view’s own key (${key})`);
      const label = check.title(option, 'label', at, 40);
      const kind = option['type'];
      if (!(OPTION_TYPES as readonly unknown[]).includes(kind)) {
        check.fail(`${at}.type`, `must be one of ${OPTION_TYPES.join(', ')}`);
        return;
      }
      if (!key || !label) return;
      switch (kind) {
        case 'property':
          options.push({ key, label, type: 'property' });
          break;
        case 'text': {
          const placeholder = check.string(option, 'placeholder', at, { optional: true, max: 60 });
          options.push({ key, label, type: 'text', ...(placeholder ? { placeholder } : {}) });
          break;
        }
        case 'toggle': {
          const fallback = option['default'];
          if (fallback !== undefined && typeof fallback !== 'boolean')
            check.fail(`${at}.default`, 'must be true or false');
          options.push({
            key,
            label,
            type: 'toggle',
            ...(typeof fallback === 'boolean' ? { default: fallback } : {}),
          });
          break;
        }
        case 'number': {
          const number = (name: string, optional = false): number | undefined => {
            const got = option[name];
            if (got === undefined && optional) return undefined;
            if (typeof got !== 'number' || !Number.isFinite(got)) {
              check.fail(`${at}.${name}`, 'must be a number');
              return undefined;
            }
            return got;
          };
          const min = number('min');
          const max = number('max');
          const step = number('step', true);
          const fallback = number('default', true);
          if (min === undefined || max === undefined) return;
          if (min >= max) check.fail(`${at}.max`, 'must be more than min');
          if (fallback !== undefined && (fallback < min || fallback > max))
            check.fail(`${at}.default`, 'must be between min and max');
          if (step !== undefined && step <= 0) check.fail(`${at}.step`, 'must be more than 0');
          options.push({
            key,
            label,
            type: 'number',
            min,
            max,
            ...(step !== undefined ? { step } : {}),
            ...(fallback !== undefined ? { default: fallback } : {}),
          });
          break;
        }
        case 'choice': {
          const choices: { value: string; label: string }[] = [];
          const items = check.array(option, 'choices');
          if (items.length < 2 || items.length > 6)
            check.fail(`${at}.choices`, 'must hold 2 to 6 choices');
          items.forEach((item, c) => {
            const place = `${at}.choices[${c}]`;
            const choice = check.object(item, place);
            if (!choice) return;
            const choiceValue = check.string(choice, 'value', place, { max: 40 });
            const choiceLabel = check.title(choice, 'label', place, 24);
            if (choiceValue && choiceLabel)
              choices.push({ value: choiceValue, label: choiceLabel });
          });
          check.unique(
            choices.map((each) => each.value),
            `${at}.choices`,
            'value',
          );
          const fallback = check.string(option, 'default', at, { optional: true, max: 40 });
          if (fallback && !choices.some((each) => each.value === fallback))
            check.fail(`${at}.default`, 'must be one of its choices');
          options.push({
            key,
            label,
            type: 'choice',
            choices,
            ...(fallback ? { default: fallback } : {}),
          });
          break;
        }
      }
    });
    check.unique(
      options.map((each) => each.key),
      `${field}.options`,
      'key',
    );
    if (
      type &&
      !CORE_LAYOUTS.has(type) &&
      viewName &&
      entry &&
      (KIND_ICONS as readonly unknown[]).includes(icon)
    ) {
      baseViews.push({ type, name: viewName, icon: icon as KindIcon, entry, options });
    }
  });
  check.unique(
    baseViews.map((each) => each.type),
    'baseViews',
    'type',
  );
  return baseViews;
}
