---
name: parallel-ticket-pipeline
description: "Before building many YouTrack tickets in parallel in moneytracker, read the repo's docs/plans/2026-12-12-ticket-pipeline-retro.md, docs/plans/2026-12-20-pipeline-retro.md and its briefs folder"
metadata:
  node_type: memory
  type: project
  originSessionId: cf57947c-185f-4330-87d3-24223bcb288c
  modified: 2026-12-20T18:54:04.000Z
---

The lessons of the first Ready For Claude run (2026-12-12: 68 tickets in 59 merges) and the builder, merger and sorter briefs live in the repo, not here:
- [docs/plans/2026-12-12-ticket-pipeline-retro.md](docs/plans/2026-12-12-ticket-pipeline-retro.md)
- [docs/plans/2026-12-20-pipeline-retro.md](docs/plans/2026-12-20-pipeline-retro.md): the newer lessons, from four manager sessions and the import fixer
- `docs/plans/2026-12-12-ticket-pipeline-briefs/` (builder, merger, sorter and `review-brief.md`)

CLAUDE.md's Workflow section points to them.

**Why:** Pavel asked for the retrospective to be written into the repo, so that any later agent finds it.

**How to apply:** read the retro before dispatching builders. In short:
- keep three or four builders and a short merge queue;
- use a fresh merger per batch, with no messages mid-run;
- assign story rule IDs at dispatch;
- have independent reviews for sync, money, tags, budgets, balances and schema changes;
- ask before taking non-small tickets or anything you said would wait for Pavel.

Added from the 2026-12-15/16 batch (general-manager-2026-12-14, about 25 tickets with independent reviews):
- A builder once ran `pkill -f vitest` to stop a hung run, which killed another merge's gate (exit 143). Every brief says: never kill processes other than your own.
- A builder whose first brief said "do not merge" was refused by the permission check when a later message told it to merge; give merging to a fresh merger with its own brief.
- Reviews of import-write and sync changes found real bugs on almost every branch, often in a second or third round; keep the reviewer and re-send it the fix commit instead of starting a new one.

Added from the 2026-12-20 pipeline retro (five sessions, 13 to 20 Dec):
- The coordinator owns the merge wait: agents told to "wait for the lock" handed back mid-wait even with "waiting is the job" in the brief. Run one background `until` loop yourself on `.git/merge-task.lock`, `.git/MERGE_HEAD` and the 1-minute load ≤ 12, then dispatch a fresh merger. A merger that finds the lock held or `MERGE_HEAD` present reports "another merge in progress" at once; it never waits.

See [[youtrack-mcp]].
