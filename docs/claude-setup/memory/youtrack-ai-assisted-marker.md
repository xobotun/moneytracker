---
name: youtrack-ai-assisted-marker
description: "Everything Claude writes to YouTrack (tickets, comments, description sections) is marked \"ai-assisted\", since it posts under Pavel's own account"
metadata:
  node_type: memory
  type: feedback
  originSessionId: edb7001f-b1de-4d35-869c-f793a25cc1ca
  modified: 2026-12-20T20:08:01.000Z
---

Mark everything Claude or its agents write to YouTrack as AI-assisted, so Pavel can tell it from his own writing.

**Why:** the YouTrack MCP runs on Pavel's own token, so everything posts as him. Pavel, 2026-12-16: "if there is a way, remember to put "ai-assisted" flag in the request. We're using the same account, it makes easier to differentiate who wrote what."

**How to apply:**
- The YouTrack MCP tools (`create_issue`, `update_issue`, `add_issue_comment`) have no AI flag parameter, and YouTrack 2026.3's documentation has no AI-content marker (checked 2026-12-16); Pavel has since seen YouTrack label such items itself (next point).
- No issue tag. YouTrack itself labels items written through its MCP as AI-assisted. Pavel, 2026-12-20, on the pipeline retro's calls page: "Weird thing is, youtrack already marks the ai-assisted items with an ai-assisted label. Maybe it is something internal to it, and we cannot change this behaviour. All's good, no need to change." The tag `ai-assisted` does not exist (checked 2026-12-20 with `find_tags`): never call `manage_issue_tags` for it, and never create it.
- The coordinator names the epic of any follow-up a builder files, and nobody quotes a ticket ID before the ticket exists.
- Comments and sections Claude adds to a description written by Pavel: start them with a marker line `🤖 ai-assisted`, since a comment or section cannot carry a tag.
- Put this in every brief for an agent that files or edits tickets.

Related: [[youtrack-questions-in-description]], [[youtrack-mcp]].
