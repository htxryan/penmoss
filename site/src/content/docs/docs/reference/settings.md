---
title: Settings
description: Find any setting, and see which are kept in your Primary Notebook, on each device or in each notebook.
---

Open Settings with ⌘, on the Mac, or from **☰** on Android. **Search Settings**, at the top, finds a setting by its name, its help or another word for it.

## Where settings are kept

- **In your [Primary Notebook](/docs/organise/#the-primary-notebook)**, so on every device: most settings, such as custom themes, Quick Access, symbols, Daily Notes, Quick Capture and the AI prompts. **Copy Settings…** and **Keep Settings in Step** copy these to another notebook.
- **On each device**, marked with a laptop: Appearance, Sidebar (Home), Note, the AI provider and key, and everything under This Mac or This Phone.
- **Once for your Macs and once for your phones**, marked with a monitor or a phone: keyboard shortcuts.
- **In each notebook**, the same for every device and agent: its time zone, templates, name and badge.

## From the CLI or an agent

`penmoss settings` and the `get_settings` and `set_settings` tools read and change a notebook's own settings: `timeZone`, `template.daily` and `template.weekly`. Nothing else in Settings can be changed from outside the apps.
