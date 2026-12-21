/**
 * Convenience accessors over the active host's `HostWords` (`@penmoss/host-api`, A1701 & A1711).
 * Words live on each host's descriptor (`MAC_HOST`, `RELAY_HOST`, `EXTENSION_HOST`, `WEB_HOST`)
 * instead of a mutable module global.
 */
import { host, type HostWords } from '@penmoss/host-api';

export const hostWords = (): HostWords => host().words;

/** Pick Folder's line when the one notebook a repository holds is already here (A1623). */
export const alreadyHereLead = (name: string) =>
  `${name} is already on ${hostWords().here}. Pick a folder for a new notebook.`;
