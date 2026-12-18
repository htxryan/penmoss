#!/usr/bin/env node
/**
 * Uploads and publishes `penmoss-extension-chrome.zip` to the Chrome Web Store API (PEN-262 T7).
 *
 * Reads credentials strictly from environment variables injected by GitHub Actions secrets:
 * - CWS_CLIENT_ID
 * - CWS_CLIENT_SECRET
 * - CWS_REFRESH_TOKEN
 * - CWS_EXTENSION_ID
 */
import { readFileSync } from 'node:fs';

const zipPath = process.argv[2];
if (!zipPath) {
  console.error('Usage: publish-cws.mjs <path-to-chrome-zip>');
  process.exit(1);
}

const { CWS_CLIENT_ID, CWS_CLIENT_SECRET, CWS_REFRESH_TOKEN, CWS_EXTENSION_ID } = process.env;
if (!CWS_CLIENT_ID || !CWS_CLIENT_SECRET || !CWS_REFRESH_TOKEN || !CWS_EXTENSION_ID) {
  console.error('Missing CWS_* environment variables.');
  process.exit(1);
}

const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    client_id: CWS_CLIENT_ID,
    client_secret: CWS_CLIENT_SECRET,
    refresh_token: CWS_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  }),
});
if (!tokenRes.ok) {
  console.error(`Failed to exchange CWS OAuth token: HTTP ${tokenRes.status}`);
  process.exit(1);
}
const { access_token: accessToken } = await tokenRes.json();
if (!accessToken) {
  console.error('CWS OAuth response did not include access_token.');
  process.exit(1);
}

const zipBytes = readFileSync(zipPath);
const uploadRes = await fetch(
  `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${encodeURIComponent(CWS_EXTENSION_ID)}`,
  {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-api-version': '2',
      'Content-Type': 'application/zip',
    },
    body: zipBytes,
  },
);
const uploadJson = await uploadRes.json().catch(() => null);
if (!uploadRes.ok || uploadJson?.uploadState === 'FAILURE') {
  console.error('CWS upload failed:', JSON.stringify(uploadJson));
  process.exit(1);
}

const publishRes = await fetch(
  `https://www.googleapis.com/chromewebstore/v1.1/items/${encodeURIComponent(CWS_EXTENSION_ID)}/publish`,
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-api-version': '2',
    },
  },
);
const publishJson = await publishRes.json().catch(() => null);
if (!publishRes.ok) {
  console.error('CWS publish failed:', JSON.stringify(publishJson));
  process.exit(1);
}

console.log('Published Chrome Web Store package:', JSON.stringify(publishJson));
