---
title: AI Descriptions
description: Have AI write a short description of each note and tag, so agents can tell what a note holds before they open it.
---

A description is a sentence or two in a note's frontmatter (`description:`). [Agents](/docs/agents/#note-and-tag-descriptions) see it wherever the note is named, so they open only the notes that matter. AI Descriptions writes them for you.

## Turn it on

In **Settings → AI Descriptions**, pick an **AI Provider**, then set **Describe Notes** to **On**. Nothing is sent until you pick a provider.

## AI providers

| Provider                    | Who pays                                                                   |
| --------------------------- | -------------------------------------------------------------------------- |
| **Anthropic (API Key)**     | Your API key, kept encrypted on the device                                 |
| **Claude Code on This Mac** | Your Claude plan, through `claude -p` and Claude Code's sign-in (Mac only) |
| **Not Set Up** (Android)    | Nobody: your Mac describes the phone's notes once they sync                |

## Which notes are described

A note, folder or notebook set to **On** or **Off** overrides the one above it; **Inherit** follows it. The nearest one that isn't Inherit wins, up to **Describe Notes** in Settings. A note is described a couple of minutes after you stop changing it.

## Tag descriptions

A tag's description says what it's for, so agents choose tags well. **Generate AI Description**, in a tag's menu on the [Tags page](/docs/organise/#the-tags-page), writes one.

## The prompts

**Note Prompt** and **Tag Prompt**, in **Settings → AI Descriptions**, are what is sent. These tokens are filled in:

| Token             | In the note prompt               | In the tag prompt                                                  |
| ----------------- | -------------------------------- | ------------------------------------------------------------------ |
| `{{title}}`       | The note's title                 |                                                                    |
| `{{body}}`        | Its text, cut short if very long |                                                                    |
| `{{folder}}`      | Its folder's path                |                                                                    |
| `{{tag}}`         |                                  | The tag's name                                                     |
| `{{notes}}`       |                                  | Up to 100 of its notes: title and description, 160 characters each |
| `{{count}}`       |                                  | How many notes have it                                             |
| `{{tags}}`        | The note's tags                  | The other tags on those notes, with counts                         |
| `{{notebook}}`    | The notebook's name              | The notebook's name                                                |
| `{{description}}` | Its description now              | Its description now                                                |
| `{{date}}`        | Today's date                     | Today's date                                                       |

## What is sent

Only the filled-in prompt goes to your provider: straight to Anthropic, or through Claude Code on your Mac. Nothing is sent for a note set to Off, though its title can be among a tag prompt's `{{notes}}`.
