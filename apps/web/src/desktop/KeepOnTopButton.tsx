import { CommandButton } from '../shell/CommandButton';
import { macWindowStore, useMacWindowState } from './mac-window';

/**
 * Keep on top's pin (T46, D38, A720): in the main window's sidebar header and a note window's
 * top bar, highlighted while this window floats above other apps. Only in the Mac app; it runs
 * `window.keepOnTop`, as View → Keep on top and the palette do, so all three stay in step.
 */
export function KeepOnTopButton() {
  const { keepOnTop } = useMacWindowState();
  if (!macWindowStore()) return null;
  const tip = keepOnTop ? 'Kept on top of other apps: click to stop' : 'Keep on Top of Other Apps';
  return (
    <CommandButton
      command="window.keepOnTop"
      className="icon-btn keep-on-top"
      label="Keep on Top"
      tip={tip}
      icon="pin"
      iconSize={18}
      aria-pressed={keepOnTop}
      data-testid="keep-on-top"
    />
  );
}
