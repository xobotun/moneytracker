---
name: import-report-samples
description: "Pavel's real bank statements for the Import feature sit in report-samples/ (git-ignored via .git/info/exclude) with the agents' analysis; never commit or quote them"
metadata:
  node_type: memory
  type: project
  originSessionId: 875c3c80-6afa-4e6e-b3a9-99d7052161ee
  modified: 2026-12-20T18:54:04.000Z
---

Pavel put real statement exports in `report-samples/` at the repo root on 2026-11-28 (Revolut CSV/PDF of a personal and a joint account, a Revolut savings statement, an idbank AMD card PDF, a 2022 Bank CenterCredit PDF). The folder is excluded through `.git/info/exclude` (shared by every worktree), not `.gitignore`. The agents' analysis of the layouts is `report-samples/import-samples-analysis.md`; the import plans say the manager pastes it into each brief.

**Why:** they hold names, IBANs, national ID numbers and balances; the repo may be public.
**How to apply:** never commit, quote or publish values from them; tests use made-up lines in the same layouts. Worktrees don't have the folder (it is untracked): pass absolute paths to the main checkout. Design: docs/plans/2026-11-28-import-design.md. Counts-only scripts over the samples are fine for a manager or data session in the main checkout (script in the scratchpad, output counts and booleans only); builders and fixers read them only when their brief says so; briefs, messages and tickets carry invented values too (2026-12-20 pipeline retro). Pairs with [[proceed-and-let-user-flag]].
