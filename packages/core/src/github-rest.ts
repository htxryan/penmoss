/**
 * The headers every GitHub REST call sends: GitHub's JSON, the API version Penmoss is written
 * against, a user agent (GitHub refuses a request without one) and the token when there is one.
 */
export function githubHeaders(userAgent: string, token?: string | null): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': userAgent,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}
