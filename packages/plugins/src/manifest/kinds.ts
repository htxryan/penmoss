import { KIND_ID, validItemExt } from '@penmoss/model/item';
import type { Checker } from './checker';
import { KIND_ICONS, type KindIcon, type KindManifest, type KindView } from './types';

export function parseKinds(check: Checker, root: Record<string, unknown>): KindManifest[] {
  const kinds: KindManifest[] = [];
  check.array(root, 'kinds').forEach((value, i) => {
    const field = `kinds[${i}]`;
    const kind = check.object(value, field);
    if (!kind) return;
    const kindId = check.string(kind, 'id', field, {
      max: 40,
      pattern: KIND_ID,
      patternText: 'must be lower case, such as page',
    });
    const kindName = check.title(kind, 'name', field);
    const icon = kind['icon'];
    if (!(KIND_ICONS as readonly unknown[]).includes(icon)) {
      check.fail(`${field}.icon`, `must be one of the app's icons: ${KIND_ICONS.join(', ')}`);
    }
    if (kind['storage'] !== 'files') check.fail(`${field}.storage`, 'must be files');
    const extension = kind['extension'];
    if (!validItemExt(extension)) {
      check.fail(
        `${field}.extension`,
        'must be 1 to 16 lower-case letters or digits, not md or base',
      );
    }
    const viewer = check.file(kind, 'viewer', field);
    let made: KindManifest['new'];
    if (kind['new'] !== undefined) {
      const spec = check.object(kind['new'], `${field}.new`);
      if (spec) {
        const title = check.title(spec, 'title', `${field}.new`);
        const templates = check.file(spec, 'templates', `${field}.new`, true);
        if (title) made = { title, ...(templates ? { templates } : {}) };
      }
    }
    const agentGuide = check.file(kind, 'agentGuide', field, true);
    const views: KindView[] = [];
    if (kind['views'] !== undefined) {
      const list = check.array(kind, 'views');
      if (list.length === 1 || list.length > 4)
        check.fail(`${field}.views`, 'must hold 2 to 4 views');
      list.forEach((each, v) => {
        const at = `${field}.views[${v}]`;
        const view = check.object(each, at);
        if (!view) return;
        const viewId = check.string(view, 'id', at, {
          max: 20,
          pattern: KIND_ID,
          patternText: 'must be lower case, such as source',
        });
        const title = check.title(view, 'title', at, 20);
        const wide = view['wide'];
        if (wide !== undefined && typeof wide !== 'boolean')
          check.fail(`${at}.wide`, 'must be true or false');
        if (viewId && title) views.push({ id: viewId, title, ...(wide === true ? { wide } : {}) });
      });
      check.unique(
        views.map((each) => each.id),
        `${field}.views`,
      );
      if (views.length > 0 && views.every((each) => each.wide)) {
        check.fail(`${field}.views`, 'needs a view that isn’t wide, for a phone');
      }
    }
    if (kindId && kindName && viewer && validItemExt(extension)) {
      kinds.push({
        id: kindId,
        name: kindName,
        icon: icon as KindIcon,
        storage: 'files',
        extension,
        viewer,
        ...(made ? { new: made } : {}),
        ...(agentGuide ? { agentGuide } : {}),
        ...(views.length >= 2 ? { views } : {}),
      });
    }
  });
  check.unique(
    kinds.map((k) => k.id),
    'kinds',
  );
  const extensions = new Set<string>();
  kinds.forEach((k, i) => {
    if (extensions.has(k.extension))
      check.fail(`kinds[${i}].extension`, `repeats “${k.extension}”`);
    extensions.add(k.extension);
  });
  return kinds;
}
