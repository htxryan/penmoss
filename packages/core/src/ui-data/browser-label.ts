/**
 * A browser's writer label and analytics OS (PEN-201, A1709, A1713): the browser and the system
 * it runs on, as History names the writer ("Chrome on Windows", "Safari on iPhone") and as usage
 * analytics records the OS (`macos`, `windows`, `linux`, `android`, `other`). Shared by the web
 * app and the browser extension.
 */

export type BrowserAnalyticsOs = 'macos' | 'windows' | 'linux' | 'android' | 'other';

/** The browser family named in `userAgent`, or `'Browser'` when not recognised. */
export function browserName(userAgent: string): string {
  return /Edg\//.test(userAgent)
    ? 'Edge'
    : /Brave/.test(userAgent)
      ? 'Brave'
      : /Vivaldi\//.test(userAgent)
        ? 'Vivaldi'
        : /OPR\/|Opera/.test(userAgent)
          ? 'Opera'
          : /Firefox\/|FxiOS\//.test(userAgent)
            ? 'Firefox'
            : /Chrome\/|CriOS\//.test(userAgent)
              ? 'Chrome'
              : /Safari\//.test(userAgent)
                ? 'Safari'
                : 'Browser';
}

/** The system a browser runs on, as a person names it; null when the user agent doesn't say. */
function systemName(userAgent: string, touchPoints = 0): string | null {
  // iPadOS asks for the desktop site: a "Macintosh" with a touch screen is an iPad.
  return /iPhone/.test(userAgent)
    ? 'iPhone'
    : /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : /CrOS/.test(userAgent)
          ? 'ChromeOS'
          : /Windows/.test(userAgent)
            ? 'Windows'
            : /Macintosh|Mac OS X/.test(userAgent)
              ? 'Mac'
              : /Linux/.test(userAgent)
                ? 'Linux'
                : null;
}

/** Writer label such as `"Chrome on Windows"`, `"Safari on iPhone"`, or `"Browser"`. */
export function browserLabel(userAgent: string, touchPoints = 0): string {
  const browser = browserName(userAgent);
  const system = systemName(userAgent, touchPoints);
  return system ? `${browser} on ${system}` : browser;
}

/** The system as usage events name it (A1713): an iPhone's or an iPad's is `other`. */
export function analyticsOs(userAgent: string, touchPoints = 0): BrowserAnalyticsOs {
  switch (systemName(userAgent, touchPoints)) {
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
