---
title: How agents work
description: How AI agents such as Claude Code read and edit your notes through Penmoss's MCP server and CLI, and what keeps your notes safe.
---

An AI agent reaches your notebooks in one of three ways:

- **The MCP server**, for agents on your Mac: Claude Code, Codex, OpenCode, Cursor, the Claude desktop app. See [Connect an agent](/docs/agents/connect/).
- **The CLI**, `penmoss`, for agents that run shell commands. See [Agents and the CLI](/docs/reference/cli/#agents-and-the-cli).
- **Your relay**, for Claude on the web and on your phone. See [Use Penmoss in Claude](/docs/agents/claude-ai/).

All three come with the same [tools](/docs/reference/mcp/), and every notebook. Each edit is named after the agent that made it, in [History](/docs/history/) (✦) and [Agent activity](/docs/agents/activity/).

## Point an agent at a note

**Copy Agent Reference**, in a note's ⋯ menu, copies a line to paste into an agent's conversation:

```text
Reference note via Penmoss MCP tool read_note {"id":"K7QD-9HTF2CXA","asOf":"2026-12-03T13:58:40Z"}
```

Copying it syncs the notebook. `asOf` makes the agent wait for this version of the note.

## Note and tag descriptions

Agents read each note's and tag's [description](/docs/ai-descriptions/) to choose which notes to open and which tags to use.

## Safe edits

An edit is refused if that part of the note changed since the agent read it. An agent can move a note to Trash, but only you can [delete for good](/docs/history/#trash).

:::caution
A note can hold text written to mislead an agent. Connect only agents you trust with every notebook on your Mac, and check their edits in History.
:::
