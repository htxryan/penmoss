import { describe, expect, it } from 'vitest';
import { githubCall, githubInit, githubRefusal, type GitHubInit } from '../src/github/github-rest';

const answer = (status: number, body: string, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });

describe('githubInit', () => {
  it('sends GitHub’s headers, the token, and a JSON body', () => {
    const init = githubInit({
      userAgent: 'penmoss-test',
      token: 't0ken',
      method: 'POST',
      body: { a: 1 },
    });
    expect(init).toEqual({
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'penmoss-test',
        authorization: 'Bearer t0ken',
        'content-type': 'application/json',
      },
      body: '{"a":1}',
    });
  });

  it('sends a file as it is, with its type and length, and no token when there is none', () => {
    const data = new Blob([new Uint8Array(5)]);
    const init = githubInit({
      userAgent: 'x',
      file: { data, type: 'image/png' },
      accept: 'text/plain',
    });
    expect(init.method).toBe('GET');
    expect(init.body).toBe(data);
    expect(init.headers).toMatchObject({
      accept: 'text/plain',
      'content-type': 'image/png',
      'content-length': '5',
    });
    expect(init.headers).not.toHaveProperty('authorization');
  });
});

describe('githubRefusal', () => {
  it('reads GitHub’s message and its first error', async () => {
    const refusal = await githubRefusal(
      answer(
        422,
        JSON.stringify({
          message: 'Repository creation failed.',
          errors: [{ code: 'custom' }, { message: 'name already exists on this account' }],
        }),
      ),
    );
    expect(refusal).toEqual({
      status: 422,
      message: 'Repository creation failed.',
      detail: 'name already exists on this account',
      limited: false,
      retryAfter: null,
      reset: null,
    });
  });

  it('keeps a body that is not JSON as the message, cut to 500 characters', async () => {
    const refusal = await githubRefusal(answer(502, 'x'.repeat(600)));
    expect(refusal.message).toHaveLength(500);
    expect(refusal.detail).toBe('');
  });

  it('falls back to an error’s code, and reads a body through json() when there is no text()', async () => {
    const refusal = await githubRefusal({
      status: 422,
      headers: new Headers(),
      json: () =>
        Promise.resolve({ message: 'Validation Failed', errors: [{ code: 'missing_field' }] }),
    });
    expect([refusal.message, refusal.detail]).toEqual(['Validation Failed', 'missing_field']);
  });

  it.each([
    ['a 429', 429, {}, '{}', true],
    ['a 403 with none left', 403, { 'x-ratelimit-remaining': '0' }, '{}', true],
    ['a 403 with Retry-After', 403, { 'retry-after': '30' }, '{}', true],
    ['a 403 that says so', 403, {}, '{"message":"You have exceeded a secondary rate limit"}', true],
    ['a plain 403', 403, {}, '{"message":"Resource not accessible by integration"}', false],
    ['a 500', 500, { 'x-ratelimit-remaining': '0' }, '{}', false],
  ])('%s is a rate limit: %s', async (_name, status, headers, body, limited) => {
    expect((await githubRefusal(answer(status, body, headers))).limited).toBe(limited);
  });

  it('reads Retry-After in whole seconds and the reset time', async () => {
    const refusal = await githubRefusal(
      answer(403, '{}', {
        'retry-after': '1.2',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': '1700000000',
      }),
    );
    expect([refusal.retryAfter, refusal.reset]).toEqual([2, 1700000000]);
  });
});

describe('githubCall', () => {
  it('answers a 2xx, reads a refusal, and says when GitHub was not reached', async () => {
    const seen: Array<[string, GitHubInit]> = [];
    const fetcher = (url: string, init: GitHubInit) => {
      seen.push([url, init]);
      if (url.endsWith('/down')) return Promise.reject(new TypeError('fetch failed'));
      return Promise.resolve(
        url.endsWith('/ok') ? answer(200, '{}') : answer(404, '{"message":"Not Found"}'),
      );
    };
    const ok = await githubCall(fetcher, 'https://api.test/ok', {
      userAgent: 'x',
      redirect: 'error',
    });
    expect(ok.kind).toBe('answered');
    expect(seen[0]![1].redirect).toBe('error');
    const refused = await githubCall(fetcher, 'https://api.test/missing', { userAgent: 'x' });
    expect(refused).toMatchObject({
      kind: 'refused',
      refusal: { status: 404, message: 'Not Found' },
    });
    const down = await githubCall(fetcher, 'https://api.test/down', { userAgent: 'x' });
    expect(down.kind).toBe('unreached');
    // A caller may take other statuses as answers, as the transport takes a 422 when it makes a branch.
    const taken = await githubCall(
      fetcher,
      'https://api.test/missing',
      { userAgent: 'x' },
      (status) => status === 404,
    );
    expect(taken.kind).toBe('answered');
  });
});
