---
name: parallel-ticket-pipeline
description: "Before building many YouTrack tickets in parallel in moneytracker, read the repo's docs/plans/2026-12-12-ticket-pipeline-retro.md and its briefs folder"
metadata:
  node_type: memory
  type: project
  originSessionId: cf57947c-185f-4330-87d3-24223bcb288c
  modified: 2026-12-15T23:35:07.615Z
---

The lessons of the first Ready For Claude run (2026-12-12: 68 tickets in 59 merges) and the builder, merger and sorter briefs live in the repo, not here:
- [docs/plans/2026-12-12-ticket-pipeline-retro.md](docs/plans/2026-12-12-ticket-pipeline-retro.md)
- `docs/plans/2026-12-12-ticket-pipeline-briefs/`

CLAUDE.md's Workflow section points to them.

**Why:** Pavel asked for the retrospective to be written into the repo, so that any later agent finds it.

**How to apply:** read the retro before dispatching builders. In short:
- keep three or four builders and a short merge queue;
- use a fresh merger per batch, with no messages mid-run;
- assign story rule IDs at dispatch;
- have independent reviews for sync, money, tags, budgets, balances and schema changes;
- ask before taking non-small tickets or anything you said would wait for Pavel.

Added from the 2026-12-15/16 batch (general-manager-2026-12-14, about 25 tickets with independent reviews):
- Mergers and builders told to "wait for the lock" often hand back mid-wait. Tell them waiting is the job (one Monitor until-loop on the lock, `MERGE_HEAD` and the load average ≤ 12, re-armed when it expires), or run that until-loop yourself as a background Bash and dispatch the merger when it fires.
- A builder once ran `pkill -f vitest` to stop a hung run, which killed another merge's gate (exit 143). Every brief says: never kill processes other than your own.
- A builder whose first brief said "do not merge" was refused by the permission check when a later message told it to merge; give merging to a fresh merger with its own brief.
- Reviews of import-write and sync changes found real bugs on almost every branch, often in a second or third round; keep the reviewer and re-send it the fix commit instead of starting a new one.

See [[youtrack-mcp]].
