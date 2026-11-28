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
