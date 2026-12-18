---
title: Templates
description: Start notes from templates of your own, with placeholders filled in as you use them.
---

## Set up

1. Make a folder for your templates, such as **Templates**, and put a note in it for each one.
2. Choose that folder in **Settings → Templates**.

Its notes, and those of the folders inside it, are your templates. **New Note from Template…** makes a note from one; **Insert Template…** (or **Template…** in the `/` menu) puts one in at the cursor. Its tags and properties are added to the note; the note's own properties win.

## Folder Templates

In **Settings → Templates**, **Add Folder Template…** picks a folder, then a template. **New Note** in that folder, or one inside it, starts from that template; the nearest folder's wins.

## Placeholders

| Placeholder       | Becomes                                      |
| ----------------- | -------------------------------------------- |
| `{{title}}`       | The note's title                             |
| `{{date}}`        | Today, `2026-12-17`                          |
| `{{time}}`        | The time now, `14:05`                        |
| `{{date:D MMMM}}` | Today in a format of your own, `17 December` |
| `{{time:h:mm A}}` | The time in a format of your own, `2:05 PM`  |
| `{{longDate}}`    | The date in words                            |
| `{{weekday}}`     | The day of the week                          |
| `{{week}}`        | The ISO week, such as `W51`                  |

Formats use `YYYY`, `MM`, `MMMM`, `D`, `Do`, `dddd`, `ddd`, `HH`, `h`, `mm`, `A` and the rest of Moment's tokens; text in `[brackets]` stays as written. Days and times are in the notebook's [time zone](/docs/journal/#time-zone). A template titled with a placeholder, such as `Meeting {{date}}`, names the new note.

## Templater

The **Templater** plugin (on until you turn it off in **Settings → Plugins**) adds:

| Placeholder                         | Becomes                                             |
| ----------------------------------- | --------------------------------------------------- |
| `{{cursor}}`                        | Where the cursor starts                             |
| `{{prompt:Attendee}}`               | Your answer, asked before the note is made          |
| `{{prompt:Attendee\|Sam}}`          | The same, with Sam filled in                        |
| `{{date+7d}}`, `{{date-1M:D MMMM}}` | A day counted from today: `d`, `w`, `M` or `y`      |
| `{{tomorrow}}`, `{{yesterday}}`     | Tomorrow or yesterday, in a format after `:` if any |

Agents answer its questions with `create_note`'s `answers`, or `penmoss new --answer`.
