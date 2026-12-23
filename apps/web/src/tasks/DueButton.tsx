/**
 * A task's due date on the Tasks page (PEN-434): its day, or Add Date, opening the due date menu a
 * note's own chip opens (`@penmoss/editor/due-picker`).
 */
import type { PlainDate } from '@penmoss/core/periodic';
import { dueLabel } from '@penmoss/core/task-due';
import { DuePicker } from '@penmoss/editor/due-picker';
import { Icon } from '@penmoss/ui/icons';
import { useEffect, useRef, useState } from 'react';

export function DueButton({
  due,
  today,
  checked,
  words,
  onPick,
}: {
  readonly due: string | null;
  readonly today: PlainDate;
  readonly checked: boolean;
  /** The task's words, to name the button. */
  readonly words: string;
  readonly onPick: (due: string | null) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const picker = useRef<DuePicker | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => () => picker.current?.close(false), []);

  const day = today.toString();
  const when = checked || !due || due > day ? undefined : due === day ? 'today' : 'late';
  const label = due ? dueLabel(due, today) : 'Add Date';
  return (
    <button
      ref={button}
      type="button"
      className="tasks-due"
      data-ui="menu"
      data-event="tasks.due"
      data-testid="task-due"
      data-due={when}
      data-date={due ?? ''}
      data-none={due ? undefined : ''}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={due ? `Due ${label}, “${words}”` : `Add Date to “${words}”`}
      onClick={() => {
        const anchor = button.current;
        if (!anchor) return;
        picker.current ??= new DuePicker(anchor.ownerDocument);
        setOpen(true);
        picker.current.open({
          anchor,
          today,
          due,
          pick: (next) => {
            if (next !== due) onPick(next);
          },
          refocus: () => anchor.focus(),
          closed: () => setOpen(false),
        });
      }}
    >
      <Icon name="calendar" size={14} />
      <span>{label}</span>
    </button>
  );
}
