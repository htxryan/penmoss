/** Each Settings section's command (PEN-146), registered from `SETTINGS_PAGES`. */
import { useCommand } from '../commands/hooks';
import type { SettingsSection } from '../router';
import { SETTINGS_PAGES } from './settings-index';
import { sectionAvailable } from './settings-sections';

function SectionCommand({
  id,
  command,
  open,
}: {
  id: SettingsSection;
  command: string;
  open: (section: SettingsSection) => void;
}) {
  useCommand(
    command,
    () => open(id),
    () => sectionAvailable(id),
  );
  return null;
}

/** Registers each section's command, which runs `open` while its section is shown in this build. */
export function SettingsCommands({ open }: { open: (section: SettingsSection) => void }) {
  return (
    <>
      {SETTINGS_PAGES.map((page) =>
        page.command ? (
          <SectionCommand key={page.id} id={page.id} command={page.command} open={open} />
        ) : null,
      )}
    </>
  );
}
