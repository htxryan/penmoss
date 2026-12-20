---
title: Bases
description: Show notes as a table, a board, cards, a list or a map, filtered, sorted and grouped by their properties, kept in a .base file Obsidian reads too.
---

A base shows the notes that match its filter as a table, a board, cards, a list or a map of their [properties](/docs/organise/). It is a `.base` file in Obsidian's format, so Obsidian opens the same base.

## New Base

To make a blank base without **New Base…**'s steps, turn off **Settings → Note → Guided New Base**.

## Filters and new notes

A view shows the notes that match both the base's filter, in **Base Settings…**, and its own, under **Options → Filter…**. **New Note** sets the properties the filter pins, such as `status` for **status is Reading**, and goes where **Base Settings…** says, or in the filter's folder.

## Boards

Moving a card to another lane sets the property its lanes come from, or removes it in the None lane. Lanes from **Folder** move the note to that folder; lanes from a formula can't be moved between.

## Maps

A map's pins come from the property **View Settings** names, holding coordinates such as `48.85, 2.35`. Its tiles come from OpenFreeMap: to keep a notebook off the internet, turn off **Maps** in **Settings → Plugins**.

## In a note

| Write                                | Shows                                 |
| ------------------------------------ | ------------------------------------- |
| `![[Books.base]]`                    | The base's first view                 |
| `![[Books.base#Reading]]`            | Its view called Reading               |
| A `base` code block of a base's YAML | A base of its own; `this` is the note |

## On Android

A view's filter, sort, group and settings are under **Options**. Tap a cell to change it. On a board, long-press a card and drag it to another lane, or tap its ⋮ and pick a lane under **Move To**.

## Agents and the terminal

Agents list, read, query, make and change bases with the [base tools](/docs/reference/mcp/#bases); `penmoss base` does the same in the [terminal](/docs/reference/cli/).

## Formulas

A formula, in **Edit as Formula** or **Properties… → Add Formula…**, is written as in Obsidian:

| Write                                                | For                                                 |
| ---------------------------------------------------- | --------------------------------------------------- |
| `status == "Reading"`                                | A property; `note["my field"]` for one with a space |
| `file.name`, `file.key`, `file.folder`, `file.mtime` | The note's file                                     |
| `file.hasTag("book")`, `file.inFolder("Reading")`    | Tags and folders                                    |
| `rating * 2`, `pages / 100`                          | Arithmetic                                          |
| `due.date() < today()`, `now() - "7d"`               | Dates and durations                                 |
| `status.lower()`, `genres.contains("Fiction")`       | Functions on text and lists                         |
| `if(rating >= 4, "Good", "")`                        | A choice                                            |
| `formula.score`                                      | Another formula                                     |

Obsidian's [functions reference](https://help.obsidian.md/bases/functions) lists every function.
