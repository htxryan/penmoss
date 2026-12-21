/** Open Link? (A1820): a plugin's link opens only once you've seen where it goes. */
import { ConfirmDialog } from '../../shell';

export function OpenLinkDialog({
  name,
  link,
  onCancel,
  onOpen,
}: {
  readonly name: string;
  readonly link: string;
  readonly onCancel: () => void;
  readonly onOpen: () => void;
}) {
  return (
    <ConfirmDialog
      title="Open Link?"
      testId="plugin-link-dialog"
      dialog="pluginOpenLink"
      onCancel={onCancel}
      onSubmit={onOpen}
    >
      <p>
        <span data-user-text="">{name}</span> wants to open this link in your browser:
      </p>
      <p className="plugin-link" data-user-text="" data-testid="plugin-link">
        {link}
      </p>
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="plugin.open-link.cancel"
          onClick={onCancel}
          autoFocus
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="plugin.open-link.confirm"
        >
          Open
        </button>
      </div>
    </ConfirmDialog>
  );
}
