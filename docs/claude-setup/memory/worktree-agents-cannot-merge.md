---
name: worktree-agents-cannot-merge
description: "Agents started with isolation \"worktree\" were blocked from running merge-task.sh in the main checkout; merge with a non-isolated agent"
metadata:
  node_type: memory
  type: project
  originSessionId: 301ae90d-fac8-4c8c-adbd-7a4dfeb2e374
  modified: 2026-12-13T23:23:59.090Z
---

On 2026-12-13, agents started with the Agent tool's `isolation: "worktree"` were refused by the sandbox when they ran commands in the main checkout (`cd` there, or `git -C <main>`). So they could not run `scripts/merge-task.sh`, which must run on `main` in the main checkout. This hit three builders and the archive agent. One worktree agent earlier the same day did merge, so it is not consistent, but expect the block.

**Why:** a worktree agent that is told to merge stalls at the end and hands the merge back, costing a round trip.

**How to apply:** builders and fixers run in worktrees and stop after `git rebase main` and their checks. A separate agent started **without** isolation merges them, a batch per merger, running `merge-task.sh` in the foreground. A merger can also make its own small worktree with `git worktree add` for a docs or CLAUDE.md edit and merge it. Related: [[parallel-ticket-pipeline]].
