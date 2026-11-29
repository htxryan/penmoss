---
title: How agents work
description: How AI agents such as Claude Code read and edit your notes through Penmoss's MCP server and CLI, and what keeps your notes safe.
---

An AI agent reaches your notebooks in one of three ways:

| Way in                            | For                                                                                                                                | Set it up                                                  |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **The MCP server**, `penmoss mcp` | Agents on your Mac that speak [MCP](https://modelcontextprotocol.io): Claude Code, Codex, OpenCode, Cursor, the Claude desktop app | [Connect an agent](/docs/agents/connect/)                  |
| **The CLI**, `penmoss`            | Agents that run shell commands, and scripts                                                                                        | [The penmoss CLI](/docs/reference/cli/#agents-and-the-cli) |
| **Your relay**                    | Claude on the web and on your phone, which can't run anything on your Mac                                                          | [Use Penmoss in Claude](/docs/agents/claude-ai/)           |

All three offer the same [MCP tools](/docs/reference/mcp/). The server and the CLI run from the Penmoss app on your Mac and need no account, token or extra install.

## One server, every notebook

One MCP server serves every notebook on your Mac. It works on an **agent copy** of each notebook, a clone Penmoss keeps in `~/.penmoss`, so agents' edits are never mistaken for yours, and syncs it through your repository as the app does:

- it pulls when it starts and every two minutes;
- it pushes a minute after an agent's edits settle, and what is left when the agent stops it.

Your devices get the edits at their next sync. Each edit names the app and session that made it, such as **Claude Code · 7736c5e9**:

- [History](/docs/history/) marks it with ✦, and **Revert** undoes one edit without losing later ones.
- [Agent activity](/docs/agents/activity/) lists what agents moved, made or renamed, with **Undo**.
- [Comments you send](/docs/comments/#send-a-thread-to-an-agent) reach that session, from any notebook.

## Point an agent at a note

**Copy Agent Reference**, in a note's ⋯ menu (⋮ on Android), its title bar or its right-click menu in the sidebar, copies a line to paste into an agent's conversation:

```text
Reference note via Penmoss MCP tool read_note {"id":"K7QD-9HTF2CXA"}
```

`K7QD-9HTF2CXA` is the note's **short id**: four characters for its notebook, the same on every device, then eight for the note. Every MCP tool, `penmoss` command and `penmoss://note/` link takes a short id or the full 26-character id, in any case. Search and list results give both.

## Note and tag descriptions

Agents see each note's [description](/docs/ai-descriptions/) wherever a note is named (search results, lists, backlinks and the links `read_note` gives), so they can open only the notes that matter. They read [tag descriptions](/docs/organise/#the-tags-page) to choose tags. Write them yourself, or let AI Descriptions write them.

## Safe edits

- **Edits check what the agent read.** Each read gives a `baseVersion`; an edit sent with it goes ahead only if that part of the note is unchanged. Otherwise nothing changes, and the agent is told to read again.
- **Edits are small.** Agents append, replace one section, or find and replace text, rather than rewrite a note.
- **Nothing deletes a note for good.** An agent can move a note to Trash, which you can undo; only you can [delete for good](/docs/history/#trash).
- **Every edit is a commit,** so git keeps every version.

:::caution
An agent reads notes as text, and a note can hold text written to mislead it. Connect only agents you trust with every notebook on your Mac, and check their edits in History.
:::

## Disconnect an agent

Remove the server from the agent, for example `claude mcp remove penmoss`, or delete its lines from the agent's configuration. The agent copies stay, for the other agents, until you remove their notebook from the Mac.

Older copies connected by name have their own row in **Settings → Agents**: see [Agents connected by name](/docs/agents/connect/#agents-connected-by-name).
