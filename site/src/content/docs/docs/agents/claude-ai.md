---
title: Use Penmoss in Claude
description: Let Claude on the web, in the desktop app and on your phone read and edit your notebooks through your relay.
---

Claude on claude.ai, in the Claude desktop app and on your phone reaches your notebooks through your [relay](/docs/relay/). You need a relay with your notebooks added, and a Claude plan that allows custom connectors.

## Connect Claude

1. On your relay's **Notebooks** page, copy the **Connector Address**.
2. In Claude, open **Settings → Connectors → Add custom connector**, name it Penmoss, and paste the address as its URL.
3. Choose **Connect**, then **Continue with GitHub**, and sign in as the relay's owner.
4. In a conversation, turn the connector on under **+ → Connectors**.

Claude then has the same [tools](/docs/reference/mcp/) as an agent on your Mac, except search by meaning, and answers [comments](/docs/comments/#send-a-thread-to-an-agent) sent to **claude.ai**. Its edits show as **claude.ai** in [History](/docs/history/).
