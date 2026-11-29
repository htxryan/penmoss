---
title: Agent activity and undo
description: See what each agent changed in your notebooks and undo it, edit by edit.
---

| What an agent changed                                 | Where to see and undo it                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A note's text                                         | The note's [Version History](/docs/history/#version-history), marked ✦                                   |
| Folders made, renamed or moved; notes moved; settings | **Settings → Agent Activity**, for 30 days                                                               |
| Anything                                              | `git log`: each commit has a `Penmoss-Writer` line ([Commits](/docs/reference/notebook-format/#commits)) |

An edit names its session, such as **Claude Code · 7736c5e9**: the id Claude Code's `/status` or `codex resume` shows.
