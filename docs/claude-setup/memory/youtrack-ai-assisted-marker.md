---
name: youtrack-ai-assisted-marker
description: "Everything Claude writes to YouTrack (tickets, comments, description sections) is marked \"ai-assisted\", since it posts under Pavel's own account"
metadata:
  node_type: memory
  type: feedback
  originSessionId: edb7001f-b1de-4d35-869c-f793a25cc1ca
  modified: 2026-12-20T18:54:04.000Z
---

Mark everything Claude or its agents write to YouTrack as AI-assisted, so Pavel can tell it from his own writing.

**Why:** the YouTrack MCP runs on Pavel's own token, so everything posts as him. Pavel, 2026-12-16: "if there is a way, remember to put "ai-assisted" flag in the request. We're using the same account, it makes easier to differentiate who wrote what."

**How to apply:**
- The YouTrack MCP tools (`create_issue`, `update_issue`, `add_issue_comment`) have no AI flag parameter, and YouTrack 2026.3's documentation has no AI-content marker (checked 2026-12-16).
- Tickets Claude creates, or whose description it writes: add the issue tag `ai-assisted` (`manage_issue_tags`). The MCP cannot create a tag; if it doesn't exist yet, ask Pavel to create it once (or create it through the REST API with his OK). Checked 2026-12-20 with `find_tags`: the tag does not exist, and every session's tag call failed. Until it does, skip the `manage_issue_tags` call and keep the `🤖 ai-assisted` first line; Pavel is being asked on a calls page whether to create it. The coordinator names the epic of any follow-up a builder files, and nobody quotes a ticket ID before the ticket exists.
- Comments and sections Claude adds to a description written by Pavel: start them with a marker line `🤖 ai-assisted`, since a comment or section cannot carry a tag.
- Put this in every brief for an agent that files or edits tickets.

Related: [[youtrack-questions-in-description]], [[youtrack-mcp]].
