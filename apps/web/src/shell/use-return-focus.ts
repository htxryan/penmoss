import { useEffect, useState } from 'react';

/**
 * Gives the focus back to what had it when this opened (the button pressed), as a native
 * `<dialog>` does, for a sheet or a question that only leaves the page. After it has gone, and
 * only if nothing took the focus: what closed it may have put it elsewhere.
 */
export function useReturnFocus(on = true): void {
  const [opener] = useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  useEffect(() => {
    if (!on) return;
    return () => {
      queueMicrotask(() => {
        const { activeElement, body } = document;
        if (activeElement && activeElement !== body) return;
        if (opener instanceof HTMLElement && opener !== body && opener.isConnected) opener.focus();
      });
    };
  }, [on, opener]);
}
