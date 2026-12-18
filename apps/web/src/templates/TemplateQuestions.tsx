import type { TemplateQuestion } from '@penmoss/plugins';
import { useState } from 'react';
import { ConfirmDialog } from '../shell/ConfirmDialog';

/**
 * Fill in Template (PEN-363): a plugin's questions before it fills a template (Templater's
 * `{{prompt:Who}}`), one field each, labelled as the template wrote them. Cancel inserts nothing.
 */
export function TemplateQuestions({
  plugin,
  questions,
  onAnswer,
}: {
  readonly plugin: string;
  readonly questions: readonly TemplateQuestion[];
  /** The answers by name, or null when cancelled. */
  readonly onAnswer: (answers: Readonly<Record<string, string>> | null) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(questions.map((question) => [question.name, question.value])),
  );
  return (
    <ConfirmDialog
      title="Fill in Template"
      className="confirm template-questions"
      dialog="templateQuestions"
      testId="template-questions"
      onCancel={() => onAnswer(null)}
      onSubmit={() => onAnswer(values)}
    >
      {questions.map((question, index) => (
        <label key={question.name} className="settings-field">
          <span data-user-text="">{question.label}</span>
          <input
            className="input"
            value={values[question.name] ?? ''}
            autoFocus={index === 0}
            maxLength={2000}
            data-testid="template-question"
            data-event="template-questions.answer"
            onChange={(change) =>
              setValues((current) => ({ ...current, [question.name]: change.target.value }))
            }
          />
        </label>
      ))}
      <p className="t-help muted">Asked by {plugin}.</p>
      <div className="confirm-actions">
        <button
          data-ui="dismiss"
          type="button"
          className="btn"
          data-event="template-questions.cancel"
          onClick={() => onAnswer(null)}
        >
          Cancel
        </button>
        <button
          data-ui="submit"
          type="submit"
          className="btn primary"
          data-testid="template-questions-done"
          data-event="template-questions.done"
        >
          Fill In
        </button>
      </div>
    </ConfirmDialog>
  );
}
