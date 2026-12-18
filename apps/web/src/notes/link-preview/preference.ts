import { devicePref } from '../../shell/device-pref';

/** Preview Links on Hover: on unless turned off on this device, in every window at once. */
export const linkPreviewPref = devicePref<boolean>('penmoss.linkPreview', {
  parse: (stored) => stored !== 'off',
  serialise: (on) => (on ? null : 'off'),
  crossWindow: true,
});
