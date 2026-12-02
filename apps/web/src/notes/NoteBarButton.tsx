import { CommandButton } from '../shell/CommandButton';
import { NOTE_BAR_BUTTON_INFO, type NoteBarButton } from './note-bar';

/** Test ids the bar's first two buttons had before the setting (T42, T52), kept for them. */
const TEST_IDS: Partial<Record<NoteBarButton, string>> = {
  fullWidth: 'toggle-full-width',
  copyAgentReference: 'copy-agent-reference',
};

/** One of the note title bar's buttons (A1134): the same command as its ⋯ item. */
export function NoteBarButtonView({
  button,
  pressed,
  label,
}: {
  button: NoteBarButton;
  /** A toggle's state, for Full Width, Markdown Source and Quick Access. */
  pressed?: boolean | undefined;
  /** Its tip when it differs from its name (Full Width while full width). */
  label?: string | undefined;
}) {
  const info = NOTE_BAR_BUTTON_INFO[button];
  return (
    <CommandButton
      command={info.command}
      className={button === 'delete' ? 'icon-btn danger' : 'icon-btn'}
      label={info.label}
      tip={label}
      icon={info.icon}
      iconSize={18}
      aria-pressed={pressed}
      data-note-bar={button}
      data-testid={TEST_IDS[button] ?? `note-bar-${button}`}
    />
  );
}
