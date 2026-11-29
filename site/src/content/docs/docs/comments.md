---
title: Comments
description: Comment on a passage or a whole note, reply and resolve, and send a thread to an agent to act on.
---

Select text and choose **Comment** (⌘⌥⇧M). Comments sync with the notebook but stay out of the note's markdown.

## Send a thread to an agent

An agent can act on a comment, such as "Make this shorter": it reads the thread, edits the note and replies. In the thread, choose **Send To…** and a session:

| Agent                             | Gets the thread                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Claude Code, with its channel     | At once, in the running session ([set it up](/docs/agents/connect/#receive-comments-from-your-notes))  |
| **claude.ai**, through your relay | When you ask Claude to "Answer my Penmoss comments" ([Use Penmoss in Claude](/docs/agents/claude-ai/)) |
| Any other agent                   | When you ask it to check its comments ([MCP tools](/docs/reference/mcp/#comments))                     |
