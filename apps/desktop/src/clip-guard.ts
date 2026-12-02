/** Web clips on the Mac (PEN-213): what Chromium's errors mean as a clip's reasons. */
import type { ClipReason } from '@penmoss/core/clip';

/** What a failed load or fetch means, from Chromium's error (`net::ERR_…`). */
export function reasonOfError(message: string): ClipReason {
  if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/.test(message)) return 'offline';
  if (/ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|TimeoutError|aborted/i.test(message))
    return 'timeout';
  if (/ERR_TOO_MANY_REDIRECTS/.test(message)) return 'redirects';
  if (/ERR_UNSAFE_PORT|ERR_DISALLOWED_URL_SCHEME|ERR_UNKNOWN_URL_SCHEME/.test(message)) {
    return 'scheme';
  }
  return 'network';
}
