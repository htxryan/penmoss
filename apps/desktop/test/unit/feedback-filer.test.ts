/**
 * Send Feedback issue filing and deduplication ledger on the Mac (T57, A1010–A1011, PEN-406):
 * separated from `GitHubToken` so filing runs cleanly with a simple token provider stub.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fieldGroup } from '@penmoss/core/feedback';
import { TOKEN_MESSAGES } from '@penmoss/core/feedback-github';
import { FakeFeedbackGitHub } from '@penmoss/test-kit/fake-github-feedback';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chromiumInit } from '../../src/chromium-init';
import { FeedbackFiler } from '../../src/feedback-filer';
import { screenshotsOf } from '../../src/feedback-screenshots';

const TOKEN = 'fake-feedback-token';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 7]);
let dir: string;
let fake: FakeFeedbackGitHub;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'penmoss-feedback-filer-'));
  fake = new FakeFeedbackGitHub();
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const payload = (submissionId = '01JD0000000000000000000001') =>
  JSON.stringify({
    submissionId,
    type: 'feature',
    priority: 3,
    title: 'Pin folders',
    description: 'Please.',
    version: '0.1.400 (400)',
    context: { groups: [fieldGroup('app', [['Client', 'Mac']])] },
  });

function filer(
  options: { token?: string | null; onProblem?: (problem: string | null) => void } = {},
) {
  return new FeedbackFiler({
    dir,
    token: () => Promise.resolve(options.token === undefined ? TOKEN : options.token),
    noteProblem: (problem) => {
      options.onProblem?.(problem);
      return Promise.resolve();
    },
    fetch: fake.fetch,
    api: fake.base,
  });
}

describe('Send feedback filed by the Mac (A1010, A1011)', () => {
  it('waits without a token: the outbox keeps it, nothing reaches GitHub', async () => {
    const answer = await filer({ token: null }).file(payload(), []);
    expect(answer).toEqual({
      status: 0,
      body: { error: { code: 'no_github_token', message: TOKEN_MESSAGES.missing } },
    });
    expect(fake.calls).toHaveLength(0);
  });

  it('files with the screenshot, once, even after the app restarts', async () => {
    const first = await filer().file(payload(), [{ type: 'image/png', bytes: PNG }]);
    expect(first.status).toBe(201);
    expect(fake.uploads.map((upload) => upload.bytes)).toEqual([PNG]);
    expect(fake.issues[0]!.body).toContain('Sent from Penmoss Mac 0.1.400 (400)');
    // A new launch: the ledger on disk answers with the same issue.
    const again = await filer().file(payload(), [{ type: 'image/png', bytes: PNG }]);
    expect(again.status).toBe(200);
    expect(fake.issues).toHaveLength(1);
  });

  it('reports what GitHub refused the token for, and clears it once one is filed', async () => {
    const problems: Array<string | null> = [];
    const instance = filer({ onProblem: (p) => problems.push(p) });
    fake.fail('/repos/htxryan/penmoss/issues', 403, 1, {
      message: 'Resource not accessible by personal access token',
    });
    const refused = await instance.file(payload('01JD0000000000000000000002'), []);
    expect(refused.status).toBe(424);
    expect(problems).toEqual([TOKEN_MESSAGES.cannotFile]);
    expect((await instance.file(payload('01JD0000000000000000000003'), [])).status).toBe(201);
    expect(problems).toEqual([TOKEN_MESSAGES.cannotFile, null]);
  });

  it('leaves Content-Length to Chromium, which refuses one set by hand', () => {
    const init = chromiumInit({
      method: 'POST',
      headers: { 'Content-Type': 'image/png', 'Content-Length': '13' },
    });
    const headers = new Headers(init?.headers);
    expect(headers.get('content-length')).toBeNull();
    expect(headers.get('content-type')).toBe('image/png');
    expect(chromiumInit(undefined)).toBeUndefined();
  });

  it('takes only screenshots it can read', () => {
    expect(screenshotsOf([{ type: 'image/png', bytes: PNG }])).toHaveLength(1);
    expect(screenshotsOf([{ type: 'image/png', bytes: 'not bytes' }])).toBeNull();
    expect(screenshotsOf('nope')).toBeNull();
    expect(
      screenshotsOf(Array.from({ length: 7 }, () => ({ type: 'image/png', bytes: PNG }))),
    ).toBeNull();
  });
});
