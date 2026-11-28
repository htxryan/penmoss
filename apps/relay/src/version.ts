/**
 * Which relay this is (PEN-195): the source commit and its date, put in by the build
 * (scripts/build.mjs, `--define`), or `development` under `wrangler dev` and the tests. The
 * relay's pages show it, so someone running a copy of the template can tell when theirs is old.
 */
declare const RELAY_VERSION: string | undefined;

export const relayVersion: string =
  typeof RELAY_VERSION === 'string' && RELAY_VERSION ? RELAY_VERSION : 'development';

/** The user docs' page on keeping a relay up to date. */
export const UPDATE_DOCS = 'https://penmoss.app/docs/agents/claude-ai/#update-your-relay';

/**
 * Which app this relay serves at `/app` (PEN-200, A1710): `penmoss-app:<id>`, the id of the
 * built app's files (scripts/fetch-app.mjs, `appId`), put in by the build. A copy of the template
 * reads it from `index.js` to fetch the matching app (fetch-app.mjs). Null under `wrangler dev`
 * and the tests.
 */
declare const PENMOSS_APP: string | undefined;

export const appBuild: string | null =
  typeof PENMOSS_APP === 'string' && PENMOSS_APP.startsWith('penmoss-app:')
    ? PENMOSS_APP.slice('penmoss-app:'.length)
    : null;

/**
 * The Mac build's version this relay goes with (A1715), such as `0.2.1-alpha.1653`, which a
 * browser's usage events carry; put in by the build (scripts/build.mjs). `0.0.0` under
 * `wrangler dev`, the tests, and a build without the release tags.
 */
declare const PENMOSS_RELEASE: string | undefined;

export const appRelease: string =
  typeof PENMOSS_RELEASE === 'string' &&
  /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[a-z0-9.]{1,20})?$/.test(PENMOSS_RELEASE)
    ? PENMOSS_RELEASE
    : '0.0.0';
