/**
 * A git notebook's own settings (A827): its time zone and templates (T19 of PEN-219), its badge
 * (A1504) and its AI Descriptions value: every key `isNotebookSetting` names, so a phone's badge
 * change is kept, not refused (PEN-311 item 4).
 */
import {
  AI_DESCRIPTION_NOTEBOOK_SETTING,
  parseAiSetting,
  type AiSetting,
} from '@penmoss/core/ai-description';
import { isRecord } from '@penmoss/core/guards';
import { isTimeZone } from '@penmoss/core/periodic';
import { ICON_SETTING_PREFIX, iconValueProblem } from '@penmoss/core/item-icons';
import {
  GRAPH_VIEW_MAX_CHARS,
  GRAPH_VIEW_SETTING,
  isNotebookSetting,
  PLUGIN_SETTING_PREFIX,
  PLUGIN_SETTINGS_MAX_CHARS,
  TEMPLATE_MAX_CHARS,
  templateSetting,
} from '@penmoss/core/settings';
import { TEMPLATE_FOLDER_SETTING } from '@penmoss/core/templates';
import { deepEqual } from '@penmoss/model/page-data';
import {
  mergedSettings,
  readWorkspace,
  setFolderAiDescription,
  writeSetting,
} from '@penmoss/model/workspace';
import type { NotebookOps } from '../ops';
import { LocalError } from './catalog';

/** The templates a git notebook keeps (A827), and its Templates folder (PEN-363); folder templates too. */
const TEMPLATE_KEYS: readonly string[] = [
  templateSetting('daily'),
  templateSetting('weekly'),
  TEMPLATE_FOLDER_SETTING,
];

/** A folder template's key (PEN-363): core's `FOLDER_TEMPLATE_PREFIX` and a folder's id. */
const FOLDER_TEMPLATE = /^template\.for\.[A-Za-z0-9_-]{1,80}$/;

/** A folder template's value: the template note's id. */
const NOTE_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** A badge's glyph (A1504): `{ kind, value }`, never text. */
const BADGE_GLYPH = 'badge.glyph';
const BADGE_GLYPH_KINDS: readonly unknown[] = ['letter', 'number', 'icon'];

/** The longest badge or AI Descriptions value: a colour, one glyph or an icon's name. */
const SHORT_SETTING_MAX_CHARS = 64;

/** Whether the notebook keeps `key`: its time zone, templates, badge, AI Descriptions value, icons, graph view and plugins' settings. */
function keeps(key: string): boolean {
  return (
    isNotebookSetting(key) &&
    (!key.startsWith('template.') || TEMPLATE_KEYS.includes(key) || FOLDER_TEMPLATE.test(key))
  );
}

/**
 * What is wrong with a badge's glyph, or null. Which letters, numbers and icons there are is for
 * the apps that draw it: one they don't know reads as the default.
 */
function badgeGlyphProblem(value: unknown): string | null {
  const glyph =
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    BADGE_GLYPH_KINDS.includes(value.kind) &&
    typeof value.value === 'string' &&
    value.value.length > 0 &&
    value.value.length <= SHORT_SETTING_MAX_CHARS;
  return glyph ? null : 'must be a letter, a number or an icon';
}

/** What is wrong with a plugin's settings value, or null: JSON text of an object of plain values. */
function pluginSettingsProblem(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > PLUGIN_SETTINGS_MAX_CHARS)
    return `must be JSON text of at most ${PLUGIN_SETTINGS_MAX_CHARS} characters`;
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return 'must be JSON text';
  }
  if (!isRecord(json)) return 'must be a JSON object of the setting ids and their values';
  const plain = Object.values(json).every(
    (each) => typeof each === 'string' || typeof each === 'boolean' || typeof each === 'number',
  );
  return plain ? null : 'each value must be text, true or false, or a number';
}

/** The notebook's settings, for `LocalNotebook`. */
export class LocalSettings {
  constructor(private readonly ops: NotebookOps) {}

  /** `GET /api/settings`: the notebook's own (A827). */
  settings(): { settings: Record<string, unknown> } {
    const all = this.ops.settings();
    return {
      settings: Object.fromEntries(
        Object.keys(all)
          .filter((key) => keeps(key) && all[key] !== undefined)
          .sort()
          .map((key) => [key, all[key]]),
      ),
    };
  }

  /** `PUT /api/settings` (A410): `{ set, base }`, refused when one changed since its base. */
  change(body: { readonly set?: unknown; readonly base?: unknown }) {
    const set = body.set;
    const base = body.base;
    if (!isRecord(set) || !isRecord(base))
      throw new LocalError(400, 'invalid_request', 'Expected { set, base }');
    const keys = Object.keys(set);
    if (keys.length === 0) throw new LocalError(400, 'invalid_request', 'set names no setting');
    const now = this.ops.settings();
    for (const key of keys) {
      if (!keeps(key)) {
        throw new LocalError(
          403,
          'setting_not_allowed',
          `A git notebook keeps only its time zone, templates, badge, AI Descriptions value, icons, graph view and plugins' settings; ${key} is a setting of the apps`,
        );
      }
      if (!(key in base))
        throw new LocalError(400, 'invalid_request', `base must say what ${key} was`);
      const value = set[key];
      if (value === null) continue;
      if (
        key === 'timeZone' &&
        !(typeof value === 'string' && value.length <= 64 && isTimeZone(value))
      ) {
        throw new LocalError(
          400,
          'invalid_setting',
          'timeZone must be an IANA time zone, like America/Chicago',
          { key },
        );
      }
      if (FOLDER_TEMPLATE.test(key)) {
        if (!(typeof value === 'string' && NOTE_ID.test(value))) {
          throw new LocalError(400, 'invalid_setting', `${key} must be a template note's id`, {
            key,
          });
        }
        continue;
      }
      if (key.startsWith(ICON_SETTING_PREFIX)) {
        const problem = iconValueProblem(value);
        if (problem) throw new LocalError(400, 'invalid_setting', `${key}: ${problem}`, { key });
        continue;
      }
      if (key === BADGE_GLYPH) {
        const problem = badgeGlyphProblem(value);
        if (problem) throw new LocalError(400, 'invalid_setting', `${key} ${problem}`, { key });
        continue;
      }
      if (key.startsWith(PLUGIN_SETTING_PREFIX)) {
        const problem = pluginSettingsProblem(value);
        if (problem) throw new LocalError(400, 'invalid_setting', `${key}: ${problem}`, { key });
        continue;
      }
      const most = key.startsWith('template.')
        ? TEMPLATE_MAX_CHARS
        : key === GRAPH_VIEW_SETTING
          ? GRAPH_VIEW_MAX_CHARS
          : SHORT_SETTING_MAX_CHARS;
      if (key !== 'timeZone' && !(typeof value === 'string' && value.length <= most)) {
        throw new LocalError(
          400,
          'invalid_setting',
          `${key} must be text of at most ${most} characters`,
          { key },
        );
      }
    }
    // A notebook that never set its time zone reports the default one (the sync tree, A827), so a
    // base naming that default is the unset value it saw, not a change made since (A1557).
    const unchanged = (key: string) =>
      deepEqual(now[key] ?? null, base[key] ?? null) ||
      (key === 'timeZone' && now[key] === undefined && base[key] === this.ops.timeZone());
    const changedSince = keys.filter((key) => !unchanged(key));
    if (changedSince.length > 0) {
      throw new LocalError(
        409,
        'setting_changed',
        `Changed on another device since: ${changedSince.join(', ')}`,
        {
          keys: changedSince,
        },
      );
    }
    const writes = keys.filter((key) => !deepEqual(now[key] ?? null, set[key] ?? null));
    for (const key of writes) this.ops.setSetting(key, set[key] === null ? undefined : set[key]);
    return { ...this.settings(), changed: writes.length > 0 };
  }

  /** AI Descriptions setting for the notebook (`folderId` absent/null) or a folder (PEN-161, A1656). */
  aiSetting(folderId: string | null = null): { value: AiSetting } {
    const workspace = this.ops.workspace;
    if (folderId === null) {
      return {
        value: parseAiSetting(mergedSettings(workspace)[AI_DESCRIPTION_NOTEBOOK_SETTING]),
      };
    }
    const folder = readWorkspace(workspace).folders.find((each) => each.id === folderId);
    if (!folder) throw new LocalError(404, 'folder_not_found', 'No such folder');
    return { value: parseAiSetting(folder.aiDescription) };
  }

  /** Updates the AI Descriptions setting for the notebook or a folder (PEN-161, A1656). */
  setAiSetting(value: unknown, folderId: string | null = null): { value: AiSetting } {
    if (value !== 'inherit' && value !== 'on' && value !== 'off') {
      throw new LocalError(400, 'invalid_request', 'value must be inherit, on or off');
    }
    const workspace = this.ops.workspace;
    if (folderId === null) {
      writeSetting(
        workspace,
        AI_DESCRIPTION_NOTEBOOK_SETTING,
        value === 'inherit' ? undefined : value,
      );
      return {
        value: parseAiSetting(mergedSettings(workspace)[AI_DESCRIPTION_NOTEBOOK_SETTING]),
      };
    }
    const folder = readWorkspace(workspace).folders.find((each) => each.id === folderId);
    if (!folder) throw new LocalError(404, 'folder_not_found', 'No such folder');
    setFolderAiDescription(workspace, folderId, value);
    const updated = readWorkspace(workspace).folders.find((each) => each.id === folderId);
    return { value: parseAiSetting(updated?.aiDescription) };
  }
}
