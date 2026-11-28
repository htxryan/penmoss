import type { AnalyticsOs } from '@penmoss/core/analytics';

/**
 * A browser's writer label (PEN-201, A1709): the browser and the system it runs on, as History
 * names the writer, such as "Chrome on Windows" or "Safari on iPhone". Read from the user agent,
 * which is all a page has; anything not known is "a Browser".
 */
export function browserLabel(userAgent: string, touchPoints = 0): string {
  const ua = userAgent;
  const system = systemOf(ua, touchPoints);
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\/|FxiOS\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'Browser';
  return system ? `${browser} on ${system}` : browser;
}

/** The system a browser runs on, as a person names it; null when the user agent doesn't say. */
function systemOf(ua: string, touchPoints: number): string | null {
  // iPadOS asks for the desktop site: a "Macintosh" with a touch screen is an iPad.
  return /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Macintosh|Mac OS X/.test(ua)
              ? 'Mac'
              : /Linux/.test(ua)
                ? 'Linux'
                : null;
}

/** The system as usage events name it (A1713): an iPhone's or an iPad's is `other`. */
export function analyticsOs(userAgent: string, touchPoints = 0): AnalyticsOs {
  switch (systemOf(userAgent, touchPoints)) {
    case 'Mac':
      return 'macos';
    case 'Windows':
      return 'windows';
    case 'Linux':
      return 'linux';
    case 'Android':
      return 'android';
    default:
      return 'other';
  }
}
