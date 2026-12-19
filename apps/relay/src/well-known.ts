/**
 * Universal Links (macOS) and App Links (Android) verification files (PEN-353):
 * - `/.well-known/apple-app-site-association` (when `APPLE_TEAM_ID` is configured)
 * - `/.well-known/assetlinks.json` (when `ANDROID_CERT_SHA256` is configured)
 * Served publicly without auth so Apple's CDN and Android's PackageManager can verify domains.
 */

export interface WellKnownEnv {
  /** Apple Developer Team ID (10 alphanumeric chars), e.g. for `<TEAM_ID>.app.penmoss.mac`. */
  readonly APPLE_TEAM_ID?: string;
  /** Comma-separated SHA-256 cert fingerprints for Android App Links (`AA:BB:...`). */
  readonly ANDROID_CERT_SHA256?: string;
}

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'public, max-age=3600',
  'x-content-type-options': 'nosniff',
};

const TEAM_ID = /^[A-Z0-9]{10}$/;
const SHA256_FP = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i;

export function wellKnownResponse(pathname: string, env: WellKnownEnv): Response | null {
  if (pathname === '/.well-known/apple-app-site-association') {
    const team = env.APPLE_TEAM_ID?.trim().toUpperCase() ?? '';
    if (!TEAM_ID.test(team)) return null;
    const body = {
      applinks: {
        details: [
          {
            appIDs: [`${team}.app.penmoss.mac`],
            components: [{ '/': '/app/notes/*', comment: 'Open Penmoss notes and pages in-app' }],
          },
        ],
      },
    };
    return new Response(JSON.stringify(body, null, 2), { status: 200, headers: HEADERS });
  }
  if (pathname === '/.well-known/assetlinks.json') {
    const fingerprints = (env.ANDROID_CERT_SHA256 ?? '')
      .split(',')
      .map((each) => each.trim().toUpperCase())
      .filter((each) => SHA256_FP.test(each));
    if (fingerprints.length === 0) return null;
    const body = [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'app.penmoss',
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ];
    return new Response(JSON.stringify(body, null, 2), { status: 200, headers: HEADERS });
  }
  return null;
}
