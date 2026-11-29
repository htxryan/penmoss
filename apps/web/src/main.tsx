/**
 * The app's entry. In a browser at a relay's /app (PEN-201): Is This Your Computer?, this
 * browser's storage and the relay's bridge come first, alone, and only then is the app loaded
 * (A1720). Several of its modules take the page's storage as they load (this device's settings,
 * A1626), so on a shared computer they must find the tab's storage, never what outlives it (A1712).
 */
import './theme/defaults.css';
import './styles.css';
import './blocks.css';
import './links.css';
import './search/search.css';
import './feedback/feedback.css';
import './theme/theme.css';

if (import.meta.env['VITE_PENMOSS_HOST'] === 'relay') {
  await (await import('./relay/app-start')).startOnRelay();
}
await import('./app-main');
