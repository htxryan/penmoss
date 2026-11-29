---
title: Use Penmoss in Claude
description: Let Claude on the web, in the desktop app and on your phone read and edit your notebooks through your relay.
---

Claude on claude.ai, in the Claude desktop app's chats and on your phone reaches your notebooks through your [relay](/docs/relay/). For agents on your Mac, see [Connect an agent](/docs/agents/connect/).

You need a relay with your notebooks added, and a Claude plan that allows custom connectors.

## Connect Claude

1. On your relay's **Notebooks** page, choose **Copy** beside **Connector Address**.
2. In Claude, open **Settings → Connectors → Add custom connector**. Name it Penmoss, paste the address as its URL, and choose **Add**.
3. Choose **Connect**. The relay asks you to confirm: choose **Continue with GitHub** and sign in as the relay's owner. You come back to Claude.
4. In a conversation, turn the connector on under **+ → Connectors**.

Try: "Search my Penmoss notes for the garden plan and add today's watering to it."

## What Claude can do

- **Everything an agent on your Mac can:** search, read and edit notes and folders, tag them, use your daily notes, attach files, and read and restore History, with the same [MCP tools](/docs/reference/mcp/).
- **Answer your comments:** **claude.ai** is in **Send To…**. Claude answers when you next ask it to ([Comments](/docs/comments/#send-a-thread-to-an-agent)).
- **Search by words only.** Semantic Search runs only on a Mac.

Claude's edits are committed as **claude.ai** in [History](/docs/history/), where you can revert any of them.

## Other clients

Any MCP client whose sign-in returns to a `https` address can connect the same way, once its host is in the relay's `ALLOWED_REDIRECT_HOSTS` ([Change its settings](/docs/relay/manage/#change-its-settings)). Clients on your computer, such as Claude Code or Cursor, connect to the [local server](/docs/agents/connect/) instead.
