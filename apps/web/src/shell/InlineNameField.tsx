/**
 * Shared inline-rename text field (T6 of PEN-401): auto-focuses and selects its initial text,
 * commits once on Enter or blur (guarded against double-commit), cancels on Escape, and stops
 * keydown propagation so global shortcuts never fire while renaming. Enter and Escape give the
 * focus back to the note or field that had it, and Escape to a button, unless the caller moved it.
 */
import { useEffect, useRef, useState } from 'react';

export interface InlineNameFieldProps {
  readonly initial: string;
  readonly label: string;
  readonly className?: string;
  readonly placeholder?: string;
  readonly maxLength?: number;
  readonly testId?: string;
  readonly event?: string;
  readonly typed?: string;
  readonly typedField?: string;
  /** Allow committing an empty string after trimming (e.g. clearing a display name). Default false. */
  readonly allowEmpty?: boolean;
  /** Commit the current value on blur. Default true. */
  readonly commitOnBlur?: boolean;
  /** Optional validation run on the trimmed value: returning a problem string blocks commit on Enter. */
  readonly validate?: (trimmed: string) => string | null;
  /** Called when `validate` returns a problem on Enter. */
  readonly onProblem?: (problem: string) => void;
  /** Called once with the trimmed new value on commit. */
  readonly onCommit: (value: string, via: 'enter' | 'blur') => void;
  /** Called once when cancelled (Escape, or empty/invalid on blur when `allowEmpty` is false). */
  readonly onCancel: (via: 'escape' | 'blur' | 'empty') => void;
  /** Prevent click from bubbling to an enclosing button/row. */
  readonly stopClick?: boolean;
}

export function InlineNameField({
  initial,
  label,
  className,
  placeholder,
  maxLength = 200,
  testId,
  event,
  typed,
  typedField,
  allowEmpty = false,
  commitOnBlur = true,
  validate,
  onProblem,
  onCommit,
  onCancel,
  stopClick = false,
}: InlineNameFieldProps) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);
  const escaped = useRef(false);
  // Read as it first renders: `autoFocus` takes the focus before any effect runs.
  const [before] = useState(() => document.activeElement);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);
  useEffect(
    () => () => {
      const lost = document.activeElement === null || document.activeElement === document.body;
      if (!lost || !(before instanceof HTMLElement) || !before.isConnected) return;
      // A button that opened it would show its tooltip after Enter; a note or a field takes it.
      if (escaped.current || before.matches('input, textarea, [contenteditable="true"]')) {
        before.focus();
      }
    },
    [before],
  );

  const currentProblem = validate ? validate(value.trim()) : null;

  const finishCommit = (fromBlur: boolean) => {
    if (doneRef.current) return;
    const trimmed = value.trim();
    const problem = validate?.(trimmed) ?? null;
    if (problem !== null) {
      if (fromBlur) {
        doneRef.current = true;
        onCancel('blur');
        return;
      }
      onProblem?.(problem);
      if (!allowEmpty && !trimmed) {
        doneRef.current = true;
        onCancel('empty');
      }
      return;
    }
    if (!allowEmpty && !trimmed) {
      doneRef.current = true;
      onCancel(fromBlur ? 'blur' : 'empty');
      return;
    }
    doneRef.current = true;
    onCommit(trimmed, fromBlur ? 'blur' : 'enter');
  };

  const finishCancel = (via: 'escape' | 'blur') => {
    if (doneRef.current) return;
    doneRef.current = true;
    escaped.current = via === 'escape';
    onCancel(via);
  };

  return (
    <input
      ref={inputRef}
      type="text"
      className={className}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      autoFocus
      aria-label={label}
      aria-invalid={currentProblem ? true : undefined}
      data-testid={testId}
      data-event={event}
      data-typed={typed}
      data-typed-field={typedField}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={
        stopClick
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
            }
          : undefined
      }
      onBlur={() => {
        if (commitOnBlur) finishCommit(true);
        else finishCancel('blur');
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finishCommit(false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finishCancel('escape');
        }
      }}
    />
  );
}
