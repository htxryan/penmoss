/**
 * A base's popovers (PEN-269): a view's tools (Filter…, Sort…, Group…, Properties…, Results…),
 * New View, View Settings…, Base Settings… and a column's filter. Each opens under what opened
 * it, takes focus, and closes on Escape (focus back to its opener) or a press outside it.
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useTrackedDialog } from '../analytics';
import { useOutsidePress } from '../shell';

export function BasePopover({
  label,
  dialog,
  opener,
  className = '',
  testId,
  title,
  onClose,
  children,
}: {
  /** Its accessible name, and its heading unless `title` says otherwise. */
  readonly label: string;
  /** Its name in usage analytics (a DIALOG_NAMES entry). */
  readonly dialog: string;
  /** What opened it: a press there doesn't close it, and Escape gives it focus back. */
  readonly opener?: RefObject<HTMLElement | null>;
  readonly className?: string;
  readonly testId?: string;
  /** Its heading; null for none (New View names itself in its field). */
  readonly title?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useTrackedDialog(dialog);
  useOutsidePress([panel, opener], () => onClose());
  // Escape with nothing focused (a picker it opened has closed) still closes it.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.activeElement !== document.body) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  useLayoutEffect(() => {
    const place = () => {
      if (panel.current) keepInWindow(panel.current);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);
  useEffect(() => {
    const first = panel.current?.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select, button:not([disabled]), [tabindex="0"]',
    );
    first?.focus();
  }, []);
  return (
    <div
      ref={panel}
      className={`bx-pop ${className}`.trim()}
      role="dialog"
      aria-label={label}
      data-testid={testId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        opener?.current?.focus();
      }}
    >
      {title === null ? null : <h3 className="t-dialog-title">{title ?? label}</h3>}
      {children}
    </div>
  );
}

/** Between a popover and the window's edge. */
const EDGE = 8;

/**
 * Moves a popover along so that all of it is inside the window, and lets it scroll where the
 * window ends below it: it hangs from its button in CSS, and the last tab's or column's reached
 * past the edge of a narrow window.
 */
function keepInWindow(element: HTMLElement): void {
  element.style.translate = '';
  element.style.maxHeight = '';
  const { left, right, top } = element.getBoundingClientRect();
  const over = Math.max(0, right - (window.innerWidth - EDGE));
  const along = Math.max(EDGE - left, -over);
  if (along < 0 || left < EDGE) element.style.translate = `${along}px 0`;
  const room = Math.max(120, window.innerHeight - EDGE - top);
  const most = parseFloat(getComputedStyle(element).maxHeight);
  if (!(most <= room)) element.style.maxHeight = `${room}px`;
}

/** A row of a popover's settings: its label (and help) on the left, its control on the right. */
export function PopRow({
  label,
  labelFor,
  labelId,
  help,
  children,
}: {
  readonly label: ReactNode;
  readonly labelFor?: string;
  readonly labelId?: string;
  readonly help?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="settings-row bx-poprow">
      <div className="settings-row-text">
        {labelFor ? (
          <label className="settings-row-label" htmlFor={labelFor} id={labelId}>
            {label}
          </label>
        ) : (
          <span className="settings-row-label" id={labelId}>
            {label}
          </span>
        )}
        {help ? <span className="settings-row-help">{help}</span> : null}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}
