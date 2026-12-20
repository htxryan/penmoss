import { onExtension, onMac, onRelay } from '@penmoss/host-api';

/** The device a setting kept here alone is kept on, as a sentence says it. */
export const thisDevice = (): string =>
  onMac() ? 'this Mac' : onRelay() || onExtension() ? 'this browser' : 'this device';

/** What the laptop mark says, on hover, on focus and to a screen reader (A1559). */
export function deviceOnlyTip(many = false): string {
  return many
    ? `These settings are kept only on ${thisDevice()} and aren’t synced to your other devices.`
    : `This setting is kept only on ${thisDevice()} and isn’t synced to your other devices.`;
}
