/**
 * Open in App button shown in the relay browser app (`/app/notes/:id`, PEN-353): fires
 * `penmoss://note/<id>[#<fragment>]` so any self-hosted or hosted relay can hand off straight to
 * the installed Mac or Android app.
 */
import { penmossDeepLink } from '@penmoss/core/penmoss-links';
import { Icon } from '@penmoss/ui/icons';
import { host } from '@penmoss/host-api';
import { useLocation } from '../router';

export function OpenInAppButton({ id }: { readonly id: string }) {
  const location = useLocation();
  if (!host().capabilities.openInApp) return null;
  const fragment = location.hash ? location.hash.slice(1) : null;
  return (
    <a
      href={penmossDeepLink(id, fragment)}
      className="icon-btn"
      data-ui="item"
      data-event="note.open-in-app"
      data-testid="open-in-app"
      aria-label="Open in App"
      data-tip="Open in App"
    >
      <Icon name="windowNew" size={16} />
    </a>
  );
}
