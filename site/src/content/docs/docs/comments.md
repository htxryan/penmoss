---
title: Comments
description: Comment on a passage or a whole note, reply and resolve, and send a thread to an agent to act on.
---

Comments are kept with the note in your notebook, outside its markdown, so they sync to your other devices without changing the `.md` file.

## Comment on a note

- **On a passage:** select text and choose **Comment** in the formatting toolbar (⌘⌥⇧M). Type, then send with ⌘Enter. The passage stays highlighted; click it to open its thread.
- **At a point:** with nothing selected, **Comment** anchors the thread where the caret is.
- **On the whole note:** choose **Add Note Comment** in the Comments tab.
- **On Android:** **Comment** is in the selection menu, and the note's ⋮ menu has **Comments**. Tap a highlighted passage to open its thread.

## The Comments tab

**Show or Hide Comments** (⌘⌥⇧A) opens the note panel's **Comments** tab: the note's threads in the order of the note, filtered by **Open** or **Resolved**. In a thread you can **Reply**, **Resolve** (or **Reopen**), **Show in the Note** and **Delete Thread**, and edit or delete a comment of your own (**Edit Comment**, **Delete Comment**). A thread whose passage was deleted is listed last.

## Send a thread to an agent

Ask an agent to work on a passage: it reads the thread, edits the note and replies in the thread.

1. Comment on the passage with what you want, such as "Make this shorter".
2. In the thread, open **Send To…** and choose a session, under **Running** or **Not running**.
3. The thread shows **Sending to …**, **Sent to …**, **Seen**, then **Replied**. Expect 5 to 15 seconds each way.

**Stop Sending**, in the same menu, takes it back. If the session has ended, the thread says **Not sent: the session is gone**, with **Send Again**.

### Who you can send to

| Agent                             | How it gets the thread                                                                                                                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code, with its channel     | Arrives in the running session at once ([set it up](/docs/agents/connect/#receive-comments-from-your-notes)). The session is named by its folder, such as **Claude Code · garden**, and is offered for seven days after it was last seen. |
| **claude.ai**, through your relay | Waits (**Waiting for claude.ai**) until you ask Claude, in a conversation with the connector on, to "Answer my Penmoss comments" ([Use Penmoss in Claude](/docs/agents/claude-ai/)).                                                      |
| Any other agent in **Send To…**   | Waits until you ask the agent to check its comments. It finds them with `list_comment_threads` and `sentToMe: true` ([MCP tools](/docs/reference/mcp/#comments)).                                                                         |
