---
title: Comments
description: Comment on a passage or a whole note, reply and resolve, and send a thread to an agent to act on.
---

Comments sync with the notebook but stay out of the note's markdown.

## Comment on a note

- **On a passage:** select text and choose **Comment** (⌘⌥⇧M), type, then send with ⌘Enter. Click the highlighted passage later to open its thread.
- **On the whole note:** **Add Note Comment** in the note panel's **Comments** tab (⌘⌥⇧A).
- **On Android:** **Comment** is in the selection menu, and **Comments** in the note's ⋮ menu.

## Send a thread to an agent

Ask an agent to work on a passage: it reads the thread, edits the note and replies in the thread.

1. Comment on the passage with what you want, such as "Make this shorter".
2. In the thread, open **Send To…** and choose a session.

### Who you can send to

| Agent                             | How it gets the thread                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code, with its channel     | Arrives in the running session at once ([set it up](/docs/agents/connect/#receive-comments-from-your-notes)). A session is offered for seven days after it was last seen. |
| **claude.ai**, through your relay | Waits until you ask Claude, with the connector on, to "Answer my Penmoss comments" ([Use Penmoss in Claude](/docs/agents/claude-ai/)).                                    |
| Any other agent in **Send To…**   | Waits until you ask the agent to check its comments. It finds them with `list_comment_threads` and `sentToMe: true` ([MCP tools](/docs/reference/mcp/#comments)).         |
