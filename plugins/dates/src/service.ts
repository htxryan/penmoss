/**
 * Natural Language Dates' service (PEN-367): the `@` suggester and three actions, answered
 * from the phrase, today and the Insert As setting. It reaches nothing else.
 */
import { parsePlainDate } from '@penmoss/core/periodic';
import { dateOptions, formatDate, monthFirstIn, parseDate, type DateForm } from './dates';
import { penmoss, type Asked } from './penmoss';

const formOf = (asked: Asked): DateForm => {
  const form = asked.settings['format'];
  return form === 'iso' || form === 'long' ? form : 'link';
};
const todayOf = (asked: Asked) => {
  const today = parsePlainDate(asked.today);
  if (!today) throw new Error('No today');
  return today;
};

penmoss.editor.onSuggest('dates', (data) => {
  const asked = data as Asked & { readonly query: string };
  return dateOptions(asked.query, {
    today: todayOf(asked),
    now: asked.now,
    form: formOf(asked),
    monthFirst: monthFirstIn(asked.timeZone),
  });
});

penmoss.editor.onAction('convert', (data) => {
  const asked = data as Asked & { readonly selection: { readonly text: string } };
  if (!asked.selection.text.trim()) throw new Error('Select the words of a date first');
  const parsed = parseDate(asked.selection.text, todayOf(asked), monthFirstIn(asked.timeZone));
  if (!parsed) throw new Error(`“${asked.selection.text.slice(0, 40)}” isn’t a date it knows`);
  return { selection: { text: formatDate(parsed.date, formOf(asked)) } };
});

penmoss.editor.onAction('today', (data) => {
  const asked = data as Asked;
  return { selection: { text: formatDate(todayOf(asked), formOf(asked)) } };
});

penmoss.editor.onAction('time', (data) => {
  const asked = data as Asked;
  return { selection: { text: asked.now } };
});
