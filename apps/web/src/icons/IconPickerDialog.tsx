/**
 * The icon picker (A1568) from its own chunk: what opens it (a badge's Choose Icon…, a symbol's
 * glyph) keeps the page's first load as it was, and the picker comes in as it opens.
 */
import { useEffect, useEffectEvent, useState, type ComponentProps } from 'react';
import { partLoader } from '../load-part';
import { showToast } from '../toasts';
import type { IconPicker } from './IconPicker';

const load = partLoader(() => import('./IconPicker'));
let loaded: typeof IconPicker | null = null;

export function IconPickerDialog(props: ComponentProps<typeof IconPicker>) {
  const [Picker, setPicker] = useState(() => loaded);
  const failed = useEffectEvent(() => {
    showToast({ text: 'Couldn’t load the icons. Check your connection.', tone: 'error' });
    props.onClose();
  });
  useEffect(() => {
    if (loaded) return;
    let live = true;
    load().then(
      (module) => {
        loaded = module.IconPicker;
        if (live) setPicker(() => module.IconPicker);
      },
      () => {
        if (live) failed();
      },
    );
    return () => {
      live = false;
    };
  }, []);
  return Picker ? <Picker {...props} /> : null;
}
