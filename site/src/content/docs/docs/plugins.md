---
title: Pages and Plug-Ins
description: Pages, small web apps kept in your notebook, and plug-ins that add new kinds of items or blocks, each turned on on each device.
---

A plug-in adds a kind of item to your notebooks, or a kind of block to your notes. Two come with Penmoss:

- **Pages:** a page is a small web app, its HTML, CSS and JavaScript kept in your notebook as one item.
- **Excalidraw:** [drawings](/docs/editor/#drawings).

## Add a plug-in to a notebook

1. Put the plug-in's folder, with its `penmoss-plugin.json`, in the notebook's `.penmoss/plugins/` folder.
2. Commit and push it.
3. On each device, turn it on in **Settings → Plug-Ins**.

## What a plug-in can reach

A plug-in runs sealed off from the rest of Penmoss. It reaches your other notes, their comments or the internet only if **Turn On…** listed it, and only on a device where you turned it on. If an update asks to reach more, the plug-in pauses until you turn it on again.
