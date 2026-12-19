---
title: Settings
description: Find any setting, and see which are kept in your Primary Notebook, on each device or in each notebook.
---

Open Settings with ⌘, on the Mac, or from **☰** on Android. **Search Settings**, at the top, finds a setting by its name, its help or another word for it.

## Where settings are kept

- **In your [Primary Notebook](/docs/organise/#the-primary-notebook)**, so on every device: most settings, such as custom themes, Quick Access, symbols, keyboard shortcuts, Daily Notes, Quick Capture and the AI prompts. **Copy Settings…** and **Keep Settings in Step** copy these to another notebook.
- **On each device**, marked with a laptop: Appearance, Sidebar (Home), Note, which [plugins](/docs/plugins/) are on, the AI provider and key, and everything under This Mac or This Phone.
- **In each notebook**, the same for every device and agent: its time zone, templates, relay URL, name, badge, the icons on its notes, folders and tags, and each plugin's own settings.

## From the CLI or an agent

`penmoss settings` and the `get_settings` and `set_settings` tools read and change a notebook's own settings: `timeZone`, `template.daily`, `template.weekly`, `template.folder` (the Templates folder's id), `template.for.<folderId>` (that folder's [template](/docs/templates/#folder-templates)), icons: `icon.note.<id>`, `icon.folder.<id>` and `icon.tag.<name>`, each `lucide:<name>` or a character, then optionally a space and its colour (such as `lucide:rocket red` or `📚 #12ab9f`), and a plugin's settings: `plugin.<plugin id>`, JSON such as `{"format":"iso"}`. Nothing else in Settings can be changed from outside the apps.
