/**
 * Natural Language Dates' service (PEN-367): the `@` suggester and three actions, answered
 * from the phrase, today and the Insert As setting. It reaches nothing else.
 */
import { parsePlainDate } from '@penmoss/core/periodic';
import {
  penmossService,
  type PenmossService,
  type PluginAsked,
  type SelectionSnapshot,
  type SuggestRequest,
} from '@penmoss/core/plugin-api';
import { dateOptions, formatDate, monthFirstIn, parseDate, type DateForm } from './dates';

const formOf = (asked: PluginAsked): DateForm => {
  const form = asked.settings['format'];
  return form === 'iso' || form === 'long' ? form : 'link';
};

const todayOf = (asked: PluginAsked) => {
  const today = parsePlainDate(asked.today);
  if (!today) throw new Error('No today');
  return today;
};

export function registerService(penmoss: PenmossService): void {
  penmoss.editor.onSuggest('dates', (data) => {
    const asked = data as SuggestRequest;
    return dateOptions(asked.query, {
      today: todayOf(asked),
      now: asked.now,
      form: formOf(asked),
      monthFirst: monthFirstIn(asked.timeZone),
    });
  });

  penmoss.editor.onAction('convert', (data) => {
    const asked = data as PluginAsked & { readonly selection: SelectionSnapshot };
    if (!asked.selection.text.trim()) throw new Error('Select the words of a date first');
    const parsed = parseDate(asked.selection.text, todayOf(asked), monthFirstIn(asked.timeZone));
    if (!parsed) throw new Error(`“${asked.selection.text.slice(0, 40)}” isn’t a date it knows`);
    return { selection: { text: formatDate(parsed.date, formOf(asked)) } };
  });

  penmoss.editor.onAction('today', (data) => {
    const asked = data as PluginAsked;
    return { selection: { text: formatDate(todayOf(asked), formOf(asked)) } };
  });

  penmoss.editor.onAction('time', (data) => {
    const asked = data as PluginAsked;
    return { selection: { text: asked.now } };
  });
}

if (typeof globalThis !== 'undefined' && 'penmoss' in globalThis) {
  registerService(penmossService());
}
