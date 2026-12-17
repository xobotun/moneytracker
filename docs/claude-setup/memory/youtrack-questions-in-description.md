---
name: youtrack-questions-in-description
description: "A question for Pavel on a YouTrack ticket goes at the top of the description (\"## ❓ Needed from you\"), not only in a comment — comments post under his own token and read as his notes"
metadata:
  node_type: memory
  type: feedback
  originSessionId: cf57947c-185f-4330-87d3-24223bcb288c
  modified: 2026-12-16T06:58:50.185Z
---

When a YouTrack ticket needs Pavel's decision or action (State "Ready For Human"), put the question at the top of the issue's description as a "## ❓ Needed from you" section: the question, the options and a recommendation, followed by `---` and the old description. A comment alone gets missed.

**Why:** the MCP and REST calls run on Pavel's own token, so every comment appears as written by him, like a note to himself. Pavel, 2026-12-12, on MTKR-230, whose options were only in a comment: "is the ticket updated? I can't see the options anywhere."

**How to apply:**
- Prepend the section byte-exactly through REST (`POST /api/issues/<ID>` with `{"description": …}`), not by retyping through `update_issue`.
- Brief sorting and building agents the same way.
- When the question is answered, remove the section, or mark it answered.
- **A ticket that carries a "Needed from you" section is always State "Ready For Human"**, also when it is filed new (never Backlog with an open question). Pavel, 2026-12-16, after MTKR-313 and MTKR-314 were filed in Backlog with their questions: "For the latter two, please remember to set "Ready For Human" status." Put it in every brief that files or edits tickets.

See [[youtrack-mcp]].
