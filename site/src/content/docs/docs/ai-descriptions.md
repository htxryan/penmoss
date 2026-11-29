---
title: AI Descriptions
description: Have AI write a short description of each note and tag, so agents can tell what a note holds before they open it.
---

A description is a sentence or two in a note's frontmatter, as `description:`. [Agents](/docs/agents/#note-and-tag-descriptions) see it wherever the note is named, so they open only the notes that matter. You can always write one yourself; AI Descriptions writes the rest, on the Mac and on Android.

## Turn it on

The first time, each device asks **Describe Notes for Agents?**. To turn it on later:

1. Open **Settings → AI Descriptions**.
2. Under **AI Provider**, pick who writes them ([below](#ai-providers)).
3. Set **Describe Notes** to **On**.

Nothing is sent until you pick a provider.

## AI providers

The provider is set on each device and doesn't sync.

| Provider                    | How it works                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Anthropic (API Key)**     | Calls Anthropic's API, billed to your key. Paste it and choose **Save**; Penmoss checks it first. It stays on the device, encrypted (Keychain, or Android's keystore). **Test Key** and **Remove** manage it. |
| **Claude Code on This Mac** | Runs `claude -p` with Claude Code's sign-in, so your Claude plan covers it. **Check Claude Code** says whether it's installed and signed in. Mac only.                                                        |
| **Not Set Up** (Android)    | The phone leaves its notes to your Mac, which describes them once they sync.                                                                                                                                  |

**Model** picks the model; Claude Haiku, the fastest, is the default.

## Which notes are described

Each note, folder and notebook is **Inherit**, **On** or **Off**, and the nearest one that isn't Inherit wins:

1. the note's, in its **Metadata** tab under **AI Description**;
2. its folder's, then each folder above: right-click (long-press) the folder and pick under **AI Descriptions**;
3. the notebook's, on its page in **Settings → All Notebooks**;
4. **Describe Notes** in **Settings → AI Descriptions**.

The Metadata tab shows what a note comes to, such as **● On**, and which level set it.

## When

A note is described once you stop changing it, if its title, tags or text changed since its last description: after a pause (2 minutes by default), or with **At Sync**, once the notebook has synced.

| To describe          | Choose                                                                 |
| -------------------- | ---------------------------------------------------------------------- |
| One note now         | **Describe Now** in its Metadata tab                                   |
| A folder or notebook | **Describe Notes Now…** in the folder's menu or on the notebook's page |
| Every notebook       | **Describe Notes Now…** under **Describe All Notes** in Settings       |

The last two count the notes first and ask, skip notes set to Off, and stop with **Stop**. On Android they run in the background.

## Your own description

Type in the **Description** field of the Metadata tab; it is marked **Written by you**, and **Clear** removes it. While AI Descriptions is on for the note, Penmoss asks **Keep Your Description?**:

- **Keep Mine** turns AI Descriptions off for the note.
- **Let Claude Update It** lets the next change rewrite it.

An agent setting a description with `set_properties` counts as you. To show descriptions under note titles, tick **Description** in **Settings → Note → Under the Title**.

## Tag descriptions

A tag's description says what it's for, so agents choose tags well. On the [Tags page](/docs/organise/#the-tags-page), **Generate AI Description** in a tag's menu writes one, and **Generate All…** describes every tag without one, after asking. This runs only when you ask, and needs only a provider: **Describe Notes** can stay Off.

## The prompts

**Note Prompt** and **Tag Prompt**, in **Settings → AI Descriptions**, are what is sent. Click a token to insert it; a prompt without `{{body}}` or `{{notes}}` gets a warning. **Reset to Default** brings back Penmoss's. Both sync.

| Token             | In the note prompt               | In the tag prompt                                                                                      |
| ----------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `{{title}}`       | The note's title                 |                                                                                                        |
| `{{body}}`        | Its text, cut short if very long |                                                                                                        |
| `{{folder}}`      | Its folder's path                |                                                                                                        |
| `{{tag}}`         |                                  | The tag's name                                                                                         |
| `{{notes}}`       |                                  | Up to 100 of its notes, newest first: title and description (or the text's start), 160 characters each |
| `{{count}}`       |                                  | How many notes have it                                                                                 |
| `{{tags}}`        | The note's tags                  | The other tags on those notes, with counts                                                             |
| `{{notebook}}`    | The notebook's name              | The notebook's name                                                                                    |
| `{{description}}` | Its description now              | Its description now                                                                                    |
| `{{date}}`        | Today's date                     | Today's date                                                                                           |

## What is sent

Only the prompt, filled in, goes to your provider: straight to Anthropic, or through Claude Code on your Mac to Anthropic. Nothing is sent for a note set to Off, though its title can be among a tag prompt's `{{notes}}`. The description comes back into the note and syncs as any change does.
