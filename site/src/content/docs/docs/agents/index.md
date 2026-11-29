---
title: How agents work
description: How AI agents such as Claude Code read and edit your notes through Penmoss's MCP server and CLI, and what keeps your notes safe.
---

An AI agent reaches your notebooks in one of three ways:

- **The MCP server**, `penmoss mcp`, for agents on your Mac that speak [MCP](https://modelcontextprotocol.io): Claude Code, Codex, OpenCode, Cursor, the Claude desktop app. See [Connect an agent](/docs/agents/connect/).
- **The CLI**, `penmoss`, for agents that run shell commands, and scripts. See [The penmoss CLI](/docs/reference/cli/#agents-and-the-cli).
- **Your relay**, for Claude on the web and on your phone, which can't run anything on your Mac. See [Use Penmoss in Claude](/docs/agents/claude-ai/).

The server and your relay offer the same [MCP tools](/docs/reference/mcp/), and the CLI most of them as commands. The server and the CLI come with the Mac app.

## One server, every notebook

One MCP server serves every notebook on your Mac, through an **agent copy** of each in `~/.penmoss` ([when it syncs](/docs/help/sync/#when-each-device-syncs)). Your devices get the edits at their next sync. Each edit names the app and session that made it, such as **Claude Code · 7736c5e9**:

- [History](/docs/history/) marks it with ✦, and **Revert** undoes one edit without losing later ones.
- [Agent activity](/docs/agents/activity/) lists what agents moved, made or renamed, with **Undo**.
- [Comments you send](/docs/comments/#send-a-thread-to-an-agent) reach that session, from any notebook.

## Point an agent at a note

**Copy Agent Reference**, in a note's ⋯ menu (⋮ on Android), its title bar or its right-click menu in the sidebar, copies a line to paste into an agent's conversation:

```text
Reference note via Penmoss MCP tool read_note {"id":"K7QD-9HTF2CXA"}
```

`K7QD-9HTF2CXA` is the note's **short id**: four characters for its notebook, then eight for the note. Every MCP tool, `penmoss` command and `penmoss://note/` link takes a short id or the full 26-character id.

## Note and tag descriptions

Agents see each note's [description](/docs/ai-descriptions/) wherever a note is named, so they open only the notes that matter, and read [tag descriptions](/docs/organise/#the-tags-page) to choose tags.

## Safe edits

- **An edit is refused if that part of the note changed since the agent read it.**
- **Nothing deletes a note for good.** An agent can move a note to Trash, which you can undo; only you can [delete for good](/docs/history/#trash).

:::caution
An agent reads notes as text, and a note can hold text written to mislead it. Connect only agents you trust with every notebook on your Mac, and check their edits in History.
:::

## Disconnect an agent

Remove the server from the agent, for example `claude mcp remove penmoss`, or delete its lines from the agent's configuration.
