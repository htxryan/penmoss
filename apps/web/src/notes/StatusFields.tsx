import { Icon } from '@penmoss/ui/icons';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import { anchoredStyle, useAnchoredPlace } from '../shell/anchored';
import { usePopover } from '../shell/popover';
import { fittingFields } from './status-fit';

export interface StatusField {
  readonly key: string;
  readonly testId?: string;
  readonly content: ReactNode;
}

/** Between two fields, as `.status-counts` sets it (0.9rem). */
const GAP_REM = 0.9;

/**
 * The status bar's fields at its right end, on one line (PEN-311 item 8). Those that don't fit
 * beside `before` (the save status) go, from the end, behind More, which lists them in a
 * popover. The fields are measured in a hidden copy, so a field shown again fits exactly.
 */
export function StatusFields({
  fields,
  bar,
  before,
}: {
  readonly fields: readonly StatusField[];
  /** The bar they sit in. */
  readonly bar: RefObject<HTMLElement | null>;
  /** What the bar holds before them, whose width they leave. */
  readonly before: RefObject<HTMLElement | null>;
}) {
  const measure = useRef<HTMLSpanElement>(null);
  const moreMeasure = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(fields.length);
  const signature = fields.map((field) => field.key).join('|');

  useLayoutEffect(() => {
    const footer = bar.current;
    const copy = measure.current;
    if (!footer || !copy) return;
    const update = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const style = getComputedStyle(footer);
      const inner =
        footer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const gap = parseFloat(style.columnGap) || 0;
      const room = inner - (before.current?.offsetWidth ?? 0) - gap;
      const widths = [...copy.children].map((child) => (child as HTMLElement).offsetWidth);
      setFit(
        fittingFields(widths, room, {
          gap: GAP_REM * rem,
          more: moreMeasure.current?.offsetWidth ?? 0,
        }),
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(footer);
    observer.observe(copy);
    if (before.current) observer.observe(before.current);
    return () => observer.disconnect();
    // The fields' texts change their widths, which the observer on the copy sees.
  }, [bar, before, signature]);

  const shown = fields.slice(0, fit);
  const hidden = fields.slice(fit);
  return (
    <>
      <span className="status-counts" data-testid="note-counts">
        {shown.map((field) => (
          <span key={field.key} data-field={field.key} data-testid={field.testId}>
            {field.content}
          </span>
        ))}
        {hidden.length > 0 ? <MoreFields fields={hidden} /> : null}
      </span>
      {/* Outside the counts, so their text is only what shows. */}
      <span ref={measure} className="status-measure" aria-hidden="true">
        {fields.map((field) => (
          <span key={field.key}>{field.content}</span>
        ))}
        <span ref={moreMeasure} className="icon-btn status-more">
          <Icon name="more" size={14} />
        </span>
      </span>
    </>
  );
}

/** More, at the bar's right end: the fields that didn't fit, one per line. */
function MoreFields({ fields }: { readonly fields: readonly StatusField[] }) {
  const { open, setOpen, button, panel, onPanelKeyDown } = usePopover();
  const place = useAnchoredPlace(
    panel,
    () => (open ? button.current?.getBoundingClientRect() : null),
    [open, fields.length],
    { align: 'end' },
  );
  const label = `${fields.length} More`;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="icon-btn status-more"
        data-ui="item"
        data-event="note.status.more"
        data-testid="status-more"
        aria-label={label}
        aria-expanded={open}
        data-tip={label}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          // Esc closes it from its button too, where the focus stays as it opens.
          if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          }
        }}
      >
        <Icon name="more" size={14} />
      </button>
      {open ? (
        <div
          ref={panel}
          className="menu status-more-panel"
          data-testid="status-more-panel"
          role="dialog"
          aria-label="More Status"
          style={anchoredStyle(place)}
          onKeyDown={onPanelKeyDown}
        >
          {fields.map((field) => (
            <div key={field.key} data-field={field.key} data-testid={field.testId}>
              {field.content}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
