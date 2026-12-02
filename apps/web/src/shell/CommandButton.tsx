import { ariaKeyShortcuts, withKeys } from '@penmoss/editor/keys';
import { Icon, type IconName } from '@penmoss/ui/icons';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useCommands, useKeys } from '../commands/hooks';
import type { RunContext } from '../commands/center';

/**
 * A button that runs a command (T16 of PEN-219): counted by its run (`data-command`), named, with
 * the command's keys in its tooltip and `aria-keyshortcuts`, and run in the click itself, inside
 * the user's gesture (copying needs it). An icon by default; `children` in its place.
 */
export function CommandButton({
  command,
  args,
  label,
  tip,
  icon,
  iconSize,
  className = 'icon-btn',
  children,
  ...button
}: {
  readonly command: string;
  /** What the run is told (its `source`, a new tab); a button's by default. */
  readonly args?: RunContext;
  /** Its accessible name; its tooltip too, unless `tip` differs (Full Width while full width). */
  readonly label: string;
  readonly tip?: string | undefined;
  readonly icon?: IconName;
  readonly iconSize?: number;
  readonly className?: string;
  readonly children?: ReactNode;
} & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'onClick' | 'aria-label' | 'aria-keyshortcuts' | 'className' | 'children'
> & { readonly 'data-testid'?: string | undefined }) {
  const commands = useCommands();
  const keys = useKeys(command);
  return (
    <button
      type="button"
      className={className}
      data-command={command}
      aria-label={label}
      aria-keyshortcuts={ariaKeyShortcuts(keys) || undefined}
      data-tip={withKeys(tip ?? label, keys)}
      onClick={() => commands.run(command, args)}
      {...button}
    >
      {children ??
        (icon ? (
          <Icon name={icon} {...(iconSize === undefined ? {} : { size: iconSize })} />
        ) : null)}
    </button>
  );
}
