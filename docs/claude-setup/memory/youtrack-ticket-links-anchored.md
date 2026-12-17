---
name: youtrack-ticket-links-anchored
description: In YouTrack tickets, a reference to a doc section links the GitHub heading anchor (…design.md#12-as-built-2026-11-02), not just the file
metadata:
  type: feedback
---

When a YouTrack ticket cites a section of a repository doc ("design §12", "§14 'Limits found'"), make it a link to that heading's GitHub anchor: `https://github.com/xobotun/moneytracker/blob/main/<path>#<github-slug of the heading>`, not a link to the whole file or a bare "§12".

**Why:** Pavel, 2026-12-12, on MTKR-227 right after the backlog moved to YouTrack: "has a link to §12, but it's incomplete … make links more specific, where possible", with the example `…/2026-11-01-transaction-dialog-design.md#12-as-built-2026-11-02`.

**How to apply:** this applies to every ticket created or edited, by agents too, so put the rule in their briefs. Work out the anchor from the local file's heading with GitHub's slug algorithm: lowercase, drop anything that isn't a letter, number, `-`, `_` or space, then spaces become `-`, with a `-1` suffix for repeats. A rule ID such as `ACCT-04.2` links to its story heading in `docs/stories/<area>.md`. See [[youtrack-mcp]].
