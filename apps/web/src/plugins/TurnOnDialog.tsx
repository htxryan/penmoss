/**
 * Turn On… (PEN-296 T2): names what a plugin adds and what it may reach before it runs here, as
 * one dialog the item placeholder and Settings → Plugins share. Cancel and Turn On are equal.
 */
import { pluginAdds, pluginAsks, type RegisteredPlugin } from '@penmoss/plugins';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { plugins } from './service';

export function TurnOnDialog({
  notebookId,
  plugin,
  onClose,
}: {
  readonly notebookId: string;
  readonly plugin: RegisteredPlugin;
  readonly onClose: (turnedOn: boolean) => void;
}) {
  const m = plugin.manifest;
  const asks = pluginAsks(plugin);
  return (
    <ConfirmDialog
      title={
        <>
          Turn On <span data-user-text>{m.name}</span>?
        </>
      }
      testId="plugin-turn-on"
      dialog="pluginTurnOn"
      onCancel={() => onClose(false)}
      onSubmit={() => {
        plugins.turnOn(notebookId, m);
        onClose(true);
      }}
    >
      <p className="t-meta" data-user-text="">
        {m.author} · {m.version}
      </p>
      <p data-user-text="">{m.description}</p>
      <p>
        It adds <span data-user-text="">{pluginAdds(plugin)}</span>.
      </p>
      {asks.length > 0 ? (
        <>
          <p>It may:</p>
          <ul className="plugin-asks" data-testid="plugin-asks">
            {asks.map((ask) => (
              <li key={ask}>{ask}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>It asks for nothing beyond its own items.</p>
      )}
      <div className="confirm-actions">
        <button
          type="button"
          className="btn"
          data-ui="dismiss"
          data-event="plugin.turn-on.cancel"
          onClick={() => onClose(false)}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="btn primary"
          data-ui="submit"
          data-event="plugin.turn-on.confirm"
          autoFocus
        >
          Turn On
        </button>
      </div>
    </ConfirmDialog>
  );
}
