/**
 * Turn On… (PEN-296 T2): names what a plugin adds and what it may reach before it runs here, as
 * one dialog the item placeholder and Settings → Plugins share. Cancel and Turn On are equal.
 * Laid out as Ryan's option C (PEN-331): rows that say where each thing shows or what it reaches,
 * its author and version beside the buttons.
 */
import type { RegisteredPlugin } from '@penmoss/plugins';
import { ConfirmDialog } from '../shell/ConfirmDialog';
import { PluginRows } from './PluginRows';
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
  return (
    <ConfirmDialog
      title={
        <>
          Turn On <span data-user-text>{m.name}</span>?
        </>
      }
      className="confirm plugin-turn-on-dialog"
      testId="plugin-turn-on"
      dialog="pluginTurnOn"
      onCancel={() => onClose(false)}
      onSubmit={() => {
        plugins.turnOn(notebookId, m);
        onClose(true);
      }}
    >
      <p data-user-text="">{m.description}</p>
      <PluginRows plugin={plugin} />
      <div className="confirm-actions">
        <span className="plugin-by t-meta" data-user-text="" data-testid="plugin-by">
          {m.author} · {m.version}
        </span>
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
