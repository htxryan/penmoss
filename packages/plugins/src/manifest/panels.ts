import { checkWhen, ITEM_ID, type Checker } from './checker';
import type { PanelManifest } from './types';

export function parsePanels(
  check: Checker,
  root: Record<string, unknown>,
  kindIds: ReadonlySet<string>,
): PanelManifest[] {
  const panels: PanelManifest[] = [];
  check.array(root, 'panels').forEach((value, i) => {
    const field = `panels[${i}]`;
    const panel = check.object(value, field);
    if (!panel) return;
    const panelId = check.string(panel, 'id', field, {
      max: 40,
      pattern: ITEM_ID,
      patternText: 'must be lower case, such as files',
    });
    const title = check.title(panel, 'title', field, 24);
    const view = check.file(panel, 'view', field);
    const when = checkWhen(check, panel['when'], `${field}.when`, kindIds);
    if (panelId && title && view)
      panels.push({ id: panelId, title, view, ...(when ? { when } : {}) });
  });
  check.unique(
    panels.map((p) => p.id),
    'panels',
  );
  return panels;
}
