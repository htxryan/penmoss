/**
 * The analytics screens' words (PEN-137, AC41): every title, label, button and state name in
 * Title Case on both platforms, "ID" never "Id", and the Mac's string the phone's twin with
 * "Mac" for "phone", except the planned differences. Then the copy Android reads, generated as
 * Kotlin (PEN-222): `apps/android/app/src/main/java/app/penmoss/analytics/AnalyticsCopyText.kt`.
 *
 * After changing the copy, write it again:
 * `PENMOSS_WRITE_CONTRACTS=1 pnpm --filter @penmoss/core exec vitest run test/analytics-copy`.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ANALYTICS_COPY,
  analyticsCopy,
  isTitleKey,
  type CopyKey,
  type CopyPlatform,
} from '../src/analytics/copy';
import { STATE_LABELS, STATE_NAMES } from '../src/analytics/events';
import { generated, kotlinFile, kotlinLiteral } from '../src/node/kotlin-source';
import { titleCaseProblem } from '../src/title-case';

const KEYS = Object.keys(ANALYTICS_COPY) as CopyKey[];
const PLATFORMS: readonly CopyPlatform[] = ['mac', 'android', 'browser'];

/** The plan's differences between the Mac and the phone, beyond "Mac" and "phone". */
const PLANNED_DIFFERENCES: readonly CopyKey[] = [
  'consent.recorded.4',
  'privacy.logs.button',
  'limits.reset.hint',
];

describe('ANALYTICS_COPY', () => {
  it('writes every title, label, button and state name in Title Case', () => {
    const problems = KEYS.filter(isTitleKey).flatMap((key) =>
      PLATFORMS.flatMap((platform) => {
        const text = analyticsCopy(key, platform);
        if (text === '') return [];
        const problem = titleCaseProblem(text);
        return problem ? [`${key} (${platform}): ${problem}`] : [];
      }),
    );
    expect(problems).toEqual([]);
    expect(KEYS.filter(isTitleKey).length).toBeGreaterThan(40);
  });

  it('writes ID, never Id', () => {
    const wrong = KEYS.flatMap((key) =>
      PLATFORMS.filter((platform) => /\bId\b/.test(analyticsCopy(key, platform))).map(
        (platform) => `${key} (${platform})`,
      ),
    );
    expect(wrong).toEqual([]);
    expect(analyticsCopy('privacy.id.label')).toBe('Analytics ID');
    expect(analyticsCopy('privacy.resetId.button')).toBe('Reset My Analytics ID');
  });

  it('says the same on both platforms, with Mac for phone, but for the planned differences', () => {
    const differ = KEYS.filter(
      (key) =>
        analyticsCopy(key, 'mac').replace(/\bMac\b/g, 'phone') !== analyticsCopy(key, 'android'),
    );
    expect(differ).toEqual(PLANNED_DIFFERENCES);
  });

  it('keeps the Mac’s extra lines off the phone', () => {
    expect(analyticsCopy('consent.recorded.4', 'mac')).toBe(
      'CLI commands and agents’ MCP calls, by name',
    );
    expect(analyticsCopy('consent.recorded.4', 'android')).toBe('');
    expect(analyticsCopy('limits.reset.hint', 'android')).toBe('');
    expect(analyticsCopy('privacy.logs.button', 'mac')).toBe('Show Log File');
    expect(analyticsCopy('privacy.logs.button', 'android')).toBe('Share Log File');
  });

  it('says a browser’s record is on its relay, and names the browser as an install of its own', () => {
    expect(analyticsCopy('consent.body', 'browser')).toBe(
      'Penmoss keeps a record of what you do in it, by name, on your relay, and Settings → Privacy shows it. Share Usage Data sends it, this setup included, to Penmoss’s developer. Don’t Share keeps it on your relay.',
    );
    expect(analyticsCopy('consent.recorded.4', 'browser')).toBe('');
    expect(analyticsCopy('privacy.share.hint', 'browser')).toBe(
      'Sends the record to Penmoss’s developer from now on. Off, it stays on your relay.',
    );
    expect(analyticsCopy('forget.body', 'browser', { id: '5c0e8f6a…7a96' })).toBe(
      'Penmoss’s server deletes everything this browser shared under ID 5c0e8f6a…7a96, and this browser gets a new ID. The record on your relay stays.',
    );
    expect(analyticsCopy('viewer.summary', 'browser', { days: 90, id: 'X', sharing: '' })).toMatch(
      /^On your relay, kept 90 days\./,
    );
    for (const key of KEYS) expect(analyticsCopy(key, 'browser')).not.toMatch(/\bMac\b|\{device\}/);
  });

  it('names the device and fills in values, numbers in en-US', () => {
    // The same lead on every device (PEN-311 item 7).
    expect(analyticsCopy('privacy.lead', 'android')).toBe(analyticsCopy('privacy.lead', 'mac'));
    expect(analyticsCopy('privacy.lead', 'mac')).toContain('never any note content');
    expect(analyticsCopy('consent.body', 'android')).toContain('on this phone');
    expect(analyticsCopy('consent.body', 'android')).not.toContain('Mac');
    expect(analyticsCopy('prune.events.title', 'mac', { count: 41_206 })).toBe(
      'Delete 41,206 Events?',
    );
    expect(analyticsCopy('prune.logs.title', 'mac', { size: '38 MB' })).toBe(
      'Delete 38 MB of Logs?',
    );
    expect(
      analyticsCopy('prune.body', 'mac', {
        reason: analyticsCopy('prune.reason.age', 'mac', { days: 3 }),
      }),
    ).toBe(
      'They’re older than 3 days. They’re deleted from this Mac now, and raising the limit later won’t bring them back.',
    );
    expect(analyticsCopy('forget.body', 'mac', { id: '5c0e8f6a…7a96' })).toBe(
      'Penmoss’s server deletes everything this Mac shared under ID 5c0e8f6a…7a96, and this Mac gets a new ID. The record on this Mac stays.',
    );
    expect(analyticsCopy('feedback.logs.summary', 'mac', { lines: 184, size: '9.6 KB' })).toBe(
      'Anonymised Logs · 184 lines · 9.6 KB',
    );
  });

  it('leaves a placeholder it was not given', () => {
    expect(analyticsCopy('prune.events.title')).toBe('Delete {count} Events?');
  });

  it('names the states as the viewers do', () => {
    for (const name of STATE_NAMES) {
      expect(analyticsCopy(`state.${name}` as CopyKey)).toBe(STATE_LABELS[name]);
    }
  });

  it('has the consent question’s words from the plan', () => {
    expect(analyticsCopy('consent.title')).toBe('Share How You Use Penmoss?');
    expect(analyticsCopy('consent.share.button')).toBe('Share Usage Data');
    expect(analyticsCopy('consent.dontShare.button')).toBe('Don’t Share');
    expect(analyticsCopy('forget.title')).toBe('Delete Your Shared Data?');
    expect(analyticsCopy('feedback.context.title')).toBe('Captured Context');
  });
});

describe('isTitleKey', () => {
  it('picks titles, labels, buttons and states, never sentences', () => {
    expect(isTitleKey('consent.title')).toBe(true);
    expect(isTitleKey('privacy.share.label')).toBe(true);
    expect(isTitleKey('limits.reset.button')).toBe(true);
    expect(isTitleKey('state.sent')).toBe(true);
    expect(isTitleKey('consent.body')).toBe(false);
    expect(isTitleKey('privacy.share.hint')).toBe(false);
    expect(isTitleKey('limits.range')).toBe(false);
  });
});

const KOTLIN = fileURLToPath(
  new URL(
    '../../../apps/android/app/src/main/java/app/penmoss/analytics/AnalyticsCopyText.kt',
    import.meta.url,
  ),
);

/** The phone's copy, as Kotlin (PEN-222). */
function kotlin(): string {
  const android = Object.fromEntries(KEYS.map((key) => [key, analyticsCopy(key, 'android')]));
  return kotlinFile({
    pkg: 'app.penmoss.analytics',
    writer: { package: '@penmoss/core', test: 'test/analytics-copy.test.ts' },
    about: [
      'Every string of the analytics screens as the phone says it (PEN-137), from core’s',
      '`packages/core/src/analytics/copy.ts` with `{device}` filled in; [AnalyticsCopy.text] fills',
      'in the rest.',
    ],
    declarations: [
      `internal val ANALYTICS_COPY_TEXT: Map<String, String> = ${kotlinLiteral(android)}`,
    ],
  });
}

describe('AnalyticsCopyText.kt', () => {
  it('is core’s Android copy, written again after a change', () => {
    expect(generated(KOTLIN, kotlin())).toBe(kotlin());
  });
});
