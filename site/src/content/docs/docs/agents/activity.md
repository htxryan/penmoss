---
title: Agent activity and undo
description: See what each agent changed in your notebooks and undo it, edit by edit.
---

Every agent edit names the app and session that made it, such as **Claude Code · 7736c5e9**: the Claude Code session whose id starts 7736c5e9. Find it with Claude Code's `/status` or Codex's `codex resume` list to see what it was asked. An app that gives no session id gets one Penmoss made, marked **(Penmoss's id)**.

| What changed                                          | Where to see and undo it                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A note's text                                         | The note's [Version History](/docs/history/#version-history), marked ✦: **Revert** undoes one edit, **Restore** a whole version |
| Folders made, renamed or moved; notes moved; settings | **Agent Activity**, below                                                                                                       |
| Anything                                              | `git log`: each commit has a `Penmoss-Writer` line ([Commits](/docs/reference/notebook-format/#commits))                        |

## Agent Activity

**Settings → Agent Activity** lists what agents changed outside notes' text in the last 30 days, newest first, across every notebook. Each entry names the agent, the notebook and when, with **Undo**.

- **Filter** by notebook or agent with the menus by the title (on Android, also by kind of change).
- **Undo** is a change of your own, synced like any other; the entry then says **Undone by** you. If something changed the same thing since, such as a folder renamed again, Undo says so and changes nothing.

It reads each notebook's branch, so it covers every agent on any machine. Agents can't read it or undo from it.
