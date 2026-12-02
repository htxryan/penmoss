/** A git notebook's own settings (A827): its time zone and templates (T19 of PEN-219). */
import { isRecord } from '@penmoss/core/guards';
import { isTimeZone } from '@penmoss/core/periodic';
import { TEMPLATE_MAX_CHARS, templateSetting, TIME_ZONE_SETTING } from '@penmoss/core/settings';
import type { NotebookOps } from '../ops';
import { LocalError } from './catalog';

/** The settings a git notebook keeps (A827): its time zone and templates. */
const NOTEBOOK_SETTING_KEYS = [
  TIME_ZONE_SETTING,
  templateSetting('daily'),
  templateSetting('weekly'),
] as const;

/** The notebook's settings, for `LocalNotebook`. */
export class LocalSettings {
  constructor(private readonly ops: NotebookOps) {}

  /** `GET /api/settings`: the notebook's own (A827). */
  settings(): { settings: Record<string, unknown> } {
    const all = this.ops.settings();
    return {
      settings: Object.fromEntries(
        NOTEBOOK_SETTING_KEYS.filter((key) => all[key] !== undefined).map((key) => [key, all[key]]),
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
      if (!(NOTEBOOK_SETTING_KEYS as readonly string[]).includes(key)) {
        throw new LocalError(
          403,
          'setting_not_allowed',
          `A git notebook keeps only ${NOTEBOOK_SETTING_KEYS.join(', ')}; ${key} is a setting of the apps`,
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
      if (
        key !== 'timeZone' &&
        !(typeof value === 'string' && value.length <= TEMPLATE_MAX_CHARS)
      ) {
        throw new LocalError(
          400,
          'invalid_setting',
          `${key} must be text of at most ${TEMPLATE_MAX_CHARS} characters`,
          { key },
        );
      }
    }
    // A notebook that never set its time zone reports the default one (the sync tree, A827), so a
    // base naming that default is the unset value it saw, not a change made since (A1557).
    const unchanged = (key: string) =>
      (now[key] ?? null) === (base[key] ?? null) ||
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
    const writes = keys.filter((key) => (now[key] ?? null) !== (set[key] ?? null));
    for (const key of writes) this.ops.setSetting(key, set[key] === null ? undefined : set[key]);
    return { ...this.settings(), changed: writes.length > 0 };
  }
}
