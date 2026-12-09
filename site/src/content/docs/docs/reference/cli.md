---
title: CLI
description: Every penmoss command and option, its output and exit codes, git notebooks from the terminal, and agents that use the CLI.
---

`penmoss` searches, reads and edits notes from a terminal, a script or an agent, and adds and syncs notebooks. Each command works on this machine's clone of a notebook and syncs it; every change shows in the note's [History](/docs/history/).

`penmoss --help` (`-h`) and `penmoss <command> --help` print this help in the terminal; `penmoss --version` (`-V`) the version.

## Install

### From the Mac app

The Mac app is the CLI. In **Settings → Agents → The penmoss Command**, choose **Install Command**: it writes `~/.local/bin/penmoss`, a short script that runs the app.

If `~/.local/bin` is not on your terminal's PATH, add it to your shell's profile, such as `export PATH="$HOME/.local/bin:$PATH"` in `~/.zshrc`.

Without the script, run the app's CLI directly: `'/Applications/Penmoss.app/Contents/Helpers/Penmoss CLI.app/Contents/MacOS/Penmoss' --penmoss-cli <command> …`.

The Mac app's notebooks are already there: `penmoss notebook ls` lists them.

### From the source

On a machine without the app, build the CLI from the [repository](https://github.com/htxryan/penmoss) with Node 22 or later. See [Building from source](https://github.com/htxryan/penmoss/blob/main/docs/cli.md). Semantic search (`models`) needs the Mac app's `penmoss`.

## Which notebook

Add a notebook once with `penmoss notebook add <remote>` ([below](#notebooks-and-credentials)), or let the Mac app add yours. Then every note command runs on a notebook:

- **`--notebook <name>`** names it: a clone's own name, or the notebook's name as the Mac app shows it (`--notebook "Notes"`), ignoring case.
- **Without `--notebook`**, it runs on the notebook that holds the note you name by its id or short id, else on the only notebook on this machine.
- **With none, or several,** it exits 2 and says so: with none, add one with `penmoss notebook add`; with several, it names them all.

## Commands

| Command                                                                                                                                                                                                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search <query…> [--mode hybrid\|full-text\|semantic] [--tag] [--folder] [--after] [--before] [--limit]`                                                                                                | Searches notes. `hybrid` (the default) finds notes by their words and their meaning, `full-text` by words only, `semantic` by meaning only. Each result says how it was found (`foundBy`), and gives the note's [description](/docs/ai-descriptions/) when it has one. Meaning needs the model (`models fetch`) and the Mac app's `penmoss`; without it `hybrid` is words only, and `semantic` exits 7. Words accept `"phrases"`, `prefix*`, `-excluded` and `title:word`. |
| `cat <note> [--body]`                                                                                                                                                                                   | Prints the note's markdown, with its frontmatter. `--body` prints the body only.                                                                                                                                                                                                                                                                                                                                                                                           |
| `new [<title>] [-] [--text <md>] [--tag <tag>]… [--folder <folder>]`                                                                                                                                    | Creates a note and prints its id. `-t` is short for `--tag`.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `append <note> (- \| --text <md>) [--heading <h>]`                                                                                                                                                      | Adds markdown at the end of the note, or of the section under `--heading`.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `edit <note> --section <h> (- \| --text <md>) [--mode replace\|prepend\|append] [--allow-empty] [--base <version>]`                                                                                     | Replaces a section. Empty markdown, which would clear it, needs `--allow-empty`.                                                                                                                                                                                                                                                                                                                                                                                           |
| `edit <note> --replace <old> --with <new> [--all] [--scope text\|markdown] [--base <version>]`                                                                                                          | Finds and replaces text. By default it matches the text only, never link targets.                                                                                                                                                                                                                                                                                                                                                                                          |
| `daily [--date YYYY-MM-DD] [--weekly] [--body]`                                                                                                                                                         | Prints today's daily note, or this week's, making it from the template if needed.                                                                                                                                                                                                                                                                                                                                                                                          |
| `daily --append (- \| <md>) [--heading <h>] [--date] [--weekly]`                                                                                                                                        | Appends to today's note, or to the note for `--date`.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `ls [<folder>]`, `ls --recent [--limit]`, `ls --tags`, `ls --tag <tag>`                                                                                                                                 | Lists a folder, recently edited notes (20 by default, at most 500), every tag, or the notes with a tag. A note's description shows under its title.                                                                                                                                                                                                                                                                                                                        |
| `mv <note> <folder>`, `mv --folder <folder> <folder>`                                                                                                                                                   | Moves a note to an existing folder (`/` is the top level), or with `--folder` a folder and everything in it.                                                                                                                                                                                                                                                                                                                                                               |
| `trash <note>`, `restore <note>`                                                                                                                                                                        | Moves a note to Trash, or takes it out again, back into its folder (the top level if that folder has gone). Nothing deletes a note for good from the CLI.                                                                                                                                                                                                                                                                                                                  |
| `tag <note> [<tag>…] [--remove <tag>]…`                                                                                                                                                                 | Adds and removes tags, with or without `#`.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `set-title <note> <title> [--base <version>]`                                                                                                                                                           | Renames the note; its id and text stay.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `prop <note> [<name> [<value>]] [--type <type>] [--unset <name>]… [--base <version>]`                                                                                                                   | Lists the note's properties, prints one, sets one, or removes them. A value of `true` or `false` is a checkbox and a number is a number; `--type` says otherwise (`text`, `number`, `checkbox`, `date`, `datetime`, `list`, `select`, `multiselect`, a list being items separated by commas).                                                                                                                                                                              |
| `prop-type [<name> [<type>]] [--option <text>]… [--rename <old>=<new>]… [--unset]`                                                                                                                      | Lists or sets the type a property has in every note. A `select` or `multiselect` takes its options in order from `--option`; one left out is cleared from its notes, and `--rename` renames one in them instead.                                                                                                                                                                                                                                                           |
| `base ls`, `base show <base>`, `base query <base> [--view] [--limit] [--offset]`, `base new [<title>] [--folder] [--yaml <file>\|-]`, `base set <base> [--yaml <file>\|-] [--change <json>]… [--title]` | Lists, prints as `.base` YAML, queries, makes and changes [bases](/docs/bases/). A change is JSON, as the MCP's `update_base` takes it.                                                                                                                                                                                                                                                                                                                                    |
| `retag <from> <to> [--merge]`                                                                                                                                                                           | Renames a tag in every note, nested tags included. Renaming to a tag that exists merges them, and needs `--merge`.                                                                                                                                                                                                                                                                                                                                                         |
| `attach <note> <file> [--alt <text>] [--heading <h>]`                                                                                                                                                   | Stores a file of at most 50 MB in the notebook and adds it at the end of the note or section: a picture shows in the note, another file is a link.                                                                                                                                                                                                                                                                                                                         |
| `import obsidian <vault>`                                                                                                                                                                               | Brings an [Obsidian vault](/docs/organise/#obsidian-vaults) into a new folder named after it, with its bases; running it again adds only new notes.                                                                                                                                                                                                                                                                                                                        |
| `mkdir [-p] <path>`, `rename <folder> <name>`, `rmdir <folder>`                                                                                                                                         | Makes, renames or deletes a folder. `mkdir` needs the parent to exist unless `-p`. `rmdir` moves the folder to Trash and its notes up to its parent.                                                                                                                                                                                                                                                                                                                       |
| `sort <folder> manual\|alpha\|modified`                                                                                                                                                                 | Sets how the apps sort a folder; `/` is the top level.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `open <note> [--print]`                                                                                                                                                                                 | Prints the note's `penmoss://note/<id>` link and opens it in the Mac app. `--print` only prints it.                                                                                                                                                                                                                                                                                                                                                                        |
| `history <note> [--limit]`, `history <note> --version <id>`                                                                                                                                             | Lists the note's versions with their authors (agents marked ✦), or shows the lines one version changed.                                                                                                                                                                                                                                                                                                                                                                    |
| `history <note> --save`, `--restore <id>`, `--revert <id>`                                                                                                                                              | Saves a version now, brings back a version as a new change, or undoes what one version changed while keeping later edits.                                                                                                                                                                                                                                                                                                                                                  |
| `settings [<key>] [<value>] [--reset]`                                                                                                                                                                  | Shows or changes the notebook's settings: `timeZone`, `template.daily`, `template.weekly`.                                                                                                                                                                                                                                                                                                                                                                                 |
| `page new <title> [--folder <folder>] [--from <folder on disk>]`                                                                                                                                        | Makes a [page](/docs/plugins/), from the blank page or from the text files of a folder on disk.                                                                                                                                                                                                                                                                                                                                                                            |
| `page show <page> [<file>]`, `page write <page> <file> (--text <text>\| --file <file>\| --file -)`                                                                                                      | Lists a page's files or prints one; `write` makes a file hold the text given.                                                                                                                                                                                                                                                                                                                                                                                              |
| `page edit <page> <file> --find <text> --replace <text> [--all]`, `page rm`, `page mv`, `page check`                                                                                                    | Changes, removes or moves a page's file; `check` finds the files and hosts a page names but lacks.                                                                                                                                                                                                                                                                                                                                                                         |
| `plugin list`, `plugin on <id>`, `plugin off <id>`                                                                                                                                                      | Lists the notebook's plug-ins, or turns one on or off for the CLI and `penmoss mcp` on this computer.                                                                                                                                                                                                                                                                                                                                                                      |
| `plugin install <owner/name or address>`, `plugin remove <id>`                                                                                                                                          | Installs a plug-in from GitHub into the notebook, or updates it, or removes one. A github.com notebook's token reads private repositories.                                                                                                                                                                                                                                                                                                                                 |
| `notebook …`                                                                                                                                                                                            | Adds, lists, syncs and removes notebooks on this machine ([below](#notebooks-and-credentials)).                                                                                                                                                                                                                                                                                                                                                                            |
| `mcp [--notebook <name>] [--channel [--name <name>]]`                                                                                                                                                   | Runs the MCP server on every notebook with an agent copy, or on that one notebook ([MCP tools](/docs/reference/mcp/)).                                                                                                                                                                                                                                                                                                                                                     |
| `models status`, `models fetch`, `models remove`                                                                                                                                                        | The model for semantic search: whether it is here and turned on, download it into `~/.penmoss/models`, or delete it and its index. Only the Mac app's `penmoss` has these.                                                                                                                                                                                                                                                                                                 |
| `analytics [status\|on\|off\|reset\|forget]`, `analytics show [--client] [--state] [--limit] [--before <id>]`                                                                                           | Shows or changes [usage data](/docs/help/usage-data/#from-the-terminal), as **Settings → Privacy** does: whether it is shared, the analytics ID, the record on this Mac and its `limits`. It never asks.                                                                                                                                                                                                                                                                   |
| `analytics limits [set <key> <value> \| reset [<key>]]`                                                                                                                                                 | Lists the limits on what is kept, with their defaults and ranges; `set` changes one (out of range exits 2) and `reset` puts one, or all, back.                                                                                                                                                                                                                                                                                                                             |

Every note command accepts `--json`, `--notebook <name>` and `--no-sync`.

### History

`history <note>` lists the note's versions, numbered from 1 (the oldest). A note in Trash is refused (exit 5): restore it first.

### Naming notes and folders

- **A note** is its id (26 characters), its short id (such as `K7QD-9HTF2CXA`, from **Copy Agent Reference**) or its exact title, ignoring the case of A–Z. No match exits 4; several exit 6 and list their ids. An id names its notebook, so `penmoss cat K7QD-9HTF2CXA` needs no `--notebook` unless two notebooks here hold that id.
- **A folder** is its path from the top, such as `Journal/2026` (ignoring case), its id, or `/` for the top level.

### Input

`new`, `append`, `edit --section` and `daily --append` read stdin only when you pass `-`. Use `--text "…"` for inline markdown.

```sh
echo "- Shipped the release" | penmoss daily --append -
penmoss edit "Trip" --section Plans - < plans.md
git log --oneline -5 | penmoss append "Release notes" - --heading "This week"
```

### Edits and conflicts

`edit` reads the note first and sends its `baseVersion`. The edit goes ahead only if the section, or the lines around each match, are as they were when read.

- **On a conflict, nothing changes.** The CLI prints `Conflict:`, the target as it was and as it is now, and exits 5.
- **Then:** read the note again and redo the edit on the current text. Never resend the old edit unchanged.
- `--base <version>` from an earlier `cat` is accepted only while it is the note's current version.

`append` and `daily --append` send no base: adding at the end never conflicts.

### Syncing

- `search`, `cat`, `ls` and `open` sync first; the others sync before and after their change. `--no-sync` skips it.
- A failed sync only warns: the change stays on this machine for the next sync.
- Each sync waits at most 15 seconds for the host (`PENMOSS_NOTEBOOK_SYNC_TIMEOUT=<seconds>`), then pushes in the background.

## Output and exit codes

The CLI prints short lines for people. With `--json` it prints one JSON document instead, shaped like the [MCP tools'](/docs/reference/mcp/) results; edits return `{ id, changed, baseVersion, summary }`. Errors then go to stderr as `{"error":{"code","message","details"},"exitCode":N}`. `NO_COLOR` turns off colour.

| Code | Meaning                                                                                                                                                                    |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Done                                                                                                                                                                       |
| 1    | Unexpected failure: git failed, or the repository's host could not be reached (a change is kept on this machine)                                                           |
| 2    | The command line does not fit the command, or no notebook was named where one must be                                                                                      |
| 3    | Not allowed (a setting of the apps), the host refused the credentials, or the credentials file is unsafe to read                                                           |
| 4    | No such note, folder, heading, text, version, notebook or repository                                                                                                       |
| 5    | Conflict: the note changed since the base version, is in Trash or holds newer content; another `penmoss` is using the clone; `remove` would lose unpushed changes          |
| 6    | Ambiguous: a title, heading or text matches more than once                                                                                                                 |
| 7    | Refused for another reason, or by the repository's host: a refused push (branch protection, a hook, GitHub's GH007), a git rewrite of the remote, or a branch that is gone |

## Notebooks and credentials

```sh
penmoss notebook add https://github.com/you/notes.git --name notes
penmoss notebook add git@github.com:you/app.git --dir docs/notes --name app-notes
penmoss notebook add https://github.com/you/notes.git --name notes-agent --agent "Claude Code"
penmoss notebook sync
```

- **`notebook add <remote> [--branch <b>] [--dir <dir>] [--name <name>] [--agent <label>] [--token -] [--token-user <user>] [--no-sign] [--author-name <name>] [--author-email <email>]`** clones the repository and makes a notebook there if the branch has none, or opens the one it has. It writes only inside `--dir`. The clone writes as this device, or with `--agent` as that agent: use it for an agent on a machine without the Mac app. If the first push is refused, nothing is added.
- **`notebook ls`** lists them; **`notebook status <name>`** shows its writer, unpushed changes, last synced commit, sizes and signing.
- **`notebook sync [<name>] [--full] [--wait <seconds>]`** syncs now.
- **`notebook remove <name> [--force]`** removes the clone and its saved token, never the repository. It refuses while changes are unpushed (exit 5), unless `--force`.
- **`notebook token <name> (- | --forget)`** saves a token from stdin, or forgets it.
- **`notebook set <name> [--sign | --no-sign] [--author-name <name>] [--author-email <email> | --git-author]`** changes signing and the commit identity for this notebook only.

### Credentials

- git's own credential helpers and SSH keys are used.
- For HTTPS with a token, pass it on stdin with `--token -`, never on the command line, or set `PENMOSS_GIT_TOKEN`, sent only to `PENMOSS_GIT_TOKEN_HOST` (`github.com` by default).
- The token's user name is `x-access-token` unless `--token-user` says otherwise (Bitbucket: `x-token-auth`).
- A remote with a user name or password in it is refused.

A saved token goes in the keychain (macOS, or libsecret on Linux), else in `~/.penmoss/credentials.json` with mode 600.

### Commits

Commits carry your git identity (read for each commit), or the notebook's own (`notebook set --author-email`), and a `Penmoss-Writer` trailer naming the device or agent. They are signed when your git config signs commits; `--no-sign` never signs.

### On disk

One `penmoss` uses a clone at a time; another waits up to 10 seconds, then exits 5. `PENMOSS_HOME` moves the whole folder.

## Agents and the CLI

For most agents the [MCP server](/docs/agents/connect/) is simpler. For an agent that runs shell commands:

1. **Find its agent copy.** In **Settings → Agents**, open the notebook: its agent copy's row shows `penmoss … --notebook <name>`. `penmoss notebook ls` lists the copies too. Edits through it are named as an agent's, never as yours.
2. **Tell the agent how to use it**, for example in the project's `CLAUDE.md` or `AGENTS.md`:

   ```md
   ## Penmoss notes

   Use the `penmoss` CLI with `--json` and `--notebook <agent copy name>` (`penmoss --help` lists the commands).

   - Find notes: `penmoss search "<query>" --json`, then read one: `penmoss cat <id> --json`.
   - Today's journal: `echo "<markdown>" | penmoss daily --append - [--heading Notes]`.
   - Edit a section: `penmoss edit <id> --section "<heading>" - --base <baseVersion from cat> < file`.
     Exit 5 means it changed since that base: run `penmoss cat <id> --json` again and redo the edit on the new text.
   - Name notes by id; exit 6 means a title matched several notes.
   - Use `penmoss open <id> --print`, never plain `open`, which would bring up the Mac app.
   ```

3. **Allow the commands**, so the agent doesn't ask each time. In Claude Code, add `Bash(penmoss:*)` to `permissions.allow` in `.claude/settings.json`. Codex's sandbox must allow writing `~/.penmoss` and reaching the repository's host.
