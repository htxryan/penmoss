---
title: Agent activity and undo
description: See what each agent changed in your notebooks and undo it, edit by edit.
---

Every agent edit names the app and session that made it, such as **Claude Code · 7736c5e9**, the session whose id starts 7736c5e9 (Claude Code's `/status`, Codex's `codex resume`).

| What changed                                          | Where to see and undo it                                                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A note's text                                         | The note's [Version History](/docs/history/#version-history), marked ✦: **Revert** undoes one edit, **Restore** a whole version |
| Folders made, renamed or moved; notes moved; settings | **Agent Activity**, below                                                                                                       |
| Anything                                              | `git log`: each commit has a `Penmoss-Writer` line ([Commits](/docs/reference/notebook-format/#commits))                        |

## Agent Activity

**Settings → Agent Activity** lists what agents changed outside notes' text in the last 30 days, newest first, across every notebook. Each entry names the agent, the notebook and when, with **Undo**.

- **Filter** by notebook or agent with the menus by the title (on Android, also by kind of change).
- **Undo** changes nothing if the same thing changed again since, and says so.
