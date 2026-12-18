import type { TemplateEntry } from '@penmoss/core/templates';
import { insertTemplate } from '@penmoss/editor';
import type { AskQuestions, TemplateQuestion } from '@penmoss/plugins';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useCommands } from '../commands/hooks';
import { navigate, notePath, settingsPath } from '../router';
import { useSource } from '../sources/hooks';
import { showToast } from '../toasts/toasts';
import { useWorkspaceState } from '../workspace/hooks';
import type { TemplateAsk } from './template-request';
import { TemplatePicker } from './TemplatePicker';
import { TemplateQuestions } from './TemplateQuestions';
import {
  listTemplates,
  newNoteFromTemplate,
  templateFolderOf,
  templateToInsert,
} from './templates';

type Asking = {
  readonly plugin: string;
  readonly questions: readonly TemplateQuestion[];
  readonly answer: (answers: Readonly<Record<string, string>> | null) => void;
};

/**
 * The template picker and what follows a pick (PEN-363), in the notebook's scope: a new note
 * from the template, opened; or the template put in at the open note's caret. A plugin's
 * questions (Templater) come between, in Fill in Template.
 */
export function TemplateOverlay({
  ask,
  onClose,
}: {
  readonly ask: TemplateAsk;
  readonly onClose: (restoreFocus?: boolean) => void;
}) {
  const source = useSource();
  const commands = useCommands();
  const { snapshot } = useWorkspaceState();
  const [asking, setAsking] = useState<Asking | null>(null);
  // A folder's template (Settings → Templates) is known already: no picker, straight to it.
  const known = ask.mode === 'new' ? ask.templateId : undefined;
  const [busy, setBusy] = useState(known !== undefined);
  // The editor the picker opened over: the caret is in it.
  const editor = useRef(commands.editor);
  const templates = useMemo(
    () => (source ? listTemplates(source) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the snapshot is when the folders change.
    [source, snapshot],
  );
  const askQuestions: AskQuestions = (plugin, questions) =>
    new Promise((resolve) => {
      setAsking({
        plugin,
        questions,
        answer: (answers) => {
          setAsking(null);
          resolve(answers);
        },
      });
    });

  const failed = (error: unknown) => {
    onClose();
    showToast({
      text: `Couldn’t use the template: ${error instanceof Error ? error.message : String(error)}`,
      tone: 'error',
      testId: 'template-error',
    });
  };

  const choose = (template: TemplateEntry) => {
    if (busy) return;
    setBusy(true);
    apply(template);
  };

  const apply = (template: TemplateEntry) => {
    if (!source) return;
    if (ask.mode === 'new') {
      newNoteFromTemplate(source, template, ask.folderId, askQuestions).then((made) => {
        if (!made) {
          onClose();
          return;
        }
        onClose(false);
        if (made.cursor !== null) source.notes.requestBodyFocus(made.id, made.cursor);
        navigate(notePath(made.id));
      }, failed);
      return;
    }
    const target = editor.current;
    templateToInsert(source, template, ask.noteId, askQuestions).then((made) => {
      onClose(false);
      if (!made) {
        target?.editor.view.focus();
        return;
      }
      if (target && !target.editor.isDestroyed) {
        if (made.body) insertTemplate(target.editor, made.body);
        target.editor.view.focus();
      }
    }, failed);
  };

  const started = useRef(false);
  useEffect(() => {
    if (!known || started.current || !source) return;
    started.current = true;
    const template = templates.find((each) => each.id === known);
    if (template) apply(template);
    else onClose();
  });
  if (!source) return null;

  if (asking) {
    return (
      <TemplateQuestions
        plugin={asking.plugin}
        questions={asking.questions}
        onAnswer={asking.answer}
      />
    );
  }
  if (busy || known) return null;
  return (
    <TemplatePicker
      mode={ask.mode}
      templates={templates}
      hasFolder={templateFolderOf(source) !== null}
      onChoose={choose}
      onChooseFolder={() => {
        onClose(false);
        navigate(settingsPath('templates'));
      }}
      onClose={() => onClose()}
    />
  );
}
