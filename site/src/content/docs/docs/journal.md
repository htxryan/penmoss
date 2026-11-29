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

Weeks start on Monday and are numbered as ISO weeks. A note that doesn't exist yet is made from its template. Every device and agent makes the same note for the same day, so copies made apart merge into one.

- **Above a daily note:** the previous and next day, and **Week** for its week.
- **Above a weekly note:** the previous and next week, and its seven days.
- **From the keyboard:** **Previous Day or Week**, **Next Day or Week** and **The Week of This Daily Note** in the command palette.

Choosing a day or week with no note makes it.

## The calendar

The sidebar's **Calendar** shows the month: days with a note are marked, and the **Wk** column opens weekly notes. **Previous Month** and **Next Month** move it; **Show the Calendar** in the command palette brings it into view. Its keys: the arrows move by a day, Home and End go to the week's ends, and Page Up and Page Down a month.

On Android, **Journal** on Home is the same calendar, with **Today**.

## Time zone

"Today" is the day in the notebook's time zone, so a note made while travelling, or by an agent on a server, lands on the right day. A notebook starts on America/Chicago:

1. Open **Settings → Daily Notes** and click **Time Zone**.
2. Type part of a city or an offset, such as `Chicago` or `UTC+1`, and press Return. **Use This Mac's Zone** (**Use This Phone's Zone**) picks the device's zone.

The row shows which day it is in the zone you chose.

## Templates

**Settings → Daily Notes** has a **Daily Template** and a **Weekly Template**: the markdown each new note starts with, with a preview of today's or this week's note. On Android, **Write** and **Preview** are tabs.

- Changes save as you type, and apply to notes made after them.
- **Reset to Default** (**Use the Default** on Android) brings back `## Plan` and `## Notes` for a day, `## Goals` and `## Review` for a week.
- **+ Placeholder** inserts a placeholder at the cursor, or type one:

| Placeholder    | Becomes                     |
| -------------- | --------------------------- |
| `{{date}}`     | The date, `2026-11-07`      |
| `{{longDate}}` | The date in words           |
| `{{weekday}}`  | The day of the week         |
| `{{week}}`     | The ISO week, such as `W45` |
| `{{year}}`     | The year                    |
| `{{month}}`    | The month                   |

An unknown placeholder stays as typed. The time zone and templates belong to the notebook, so every device and agent uses the same ones.

## Where they are kept

Daily notes are `Journal/2026/11/2026-11-07.md` and weekly notes `Journal/2026/Weekly/2026-W45.md`; each note's title is its date or week.
