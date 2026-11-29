---
title: Daily and weekly notes
description: Keep a journal with a note for each day and each week, made from your own templates, in your time zone.
---

Daily and weekly notes live in your [Primary Notebook](/docs/organise/#the-primary-notebook).

## Today and this week

| Note                 | Open it with                                                                |
| -------------------- | --------------------------------------------------------------------------- |
| **Today's Note**     | ⌘D, **Today** in the sidebar (on Home on Android), or a day in the calendar |
| **This Week's Note** | ⌘⌥W, or **This Week** in the sidebar (on Home on Android)                   |

Weeks start on Monday and are numbered as ISO weeks. **Previous Day or Week** and **Next Day or Week**, in the command palette, step through them.

## The calendar

The sidebar's **Calendar** (**Journal** on Android) marks the days with a note; its **Wk** column opens weekly notes.

## Time zone

"Today" is the day in the notebook's time zone, America/Chicago until you change it in **Settings → Daily Notes → Time Zone**.

## Templates

**Settings → Daily Notes** has a **Daily Template** and a **Weekly Template**: the markdown each new note starts with. A change applies to notes made after it. These placeholders are filled in:

| Placeholder    | Becomes                     |
| -------------- | --------------------------- |
| `{{date}}`     | The date, `2026-11-07`      |
| `{{longDate}}` | The date in words           |
| `{{weekday}}`  | The day of the week         |
| `{{week}}`     | The ISO week, such as `W45` |
| `{{year}}`     | The year                    |
| `{{month}}`    | The month                   |

## Where they are kept

Daily notes are `Journal/2026/11/2026-11-07.md` and weekly notes `Journal/2026/Weekly/2026-W45.md`.
