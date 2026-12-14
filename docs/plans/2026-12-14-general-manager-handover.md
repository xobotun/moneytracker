# Handover: general-manager-2026-12-09 (session 301ae90d), 2026-12-14 ~10:15

The session coordinated MTKR-278's UX run, the archive of artifacts, the Ready For Claude batch and Pavel's first real import. It is near its context limit. This file is what a fresh session needs. Facts are as of writing; check `git log` and YouTrack before acting.

## State of `main`
- GitHub `origin/main` is at a9b36e18 (pushed 2026-12-14 morning).
- Local `main` is ahead by these merges, **not pushed**. Push only when Pavel says so; he pushes in batches.
  - MTKR-183 (718bf44f): "rewrite history" confirmations explain why.
  - MTKR-307 (3031055c): collapsible "Lines still waiting".
  - MTKR-301 (0b18865b): Reload works on uncontrolled pages; savings call archive (505a0aff).
  - MTKR-308 (6161e476): the version and build time in Settings.
  - MTKR-123 (5063111e): savings refund B and the GAUGE-03.8 wording.
  - MTKR-310 (83eecf62): the Always box names what it saves, a divider, the bank line's files.
  - MTKR-293 (d3acec3a): the frozen-clock test fix; CLAUDE.md note (f88a42ca).
  - MTKR-309 (aecb10d4): other tabs' updates no longer reload a tab with unsaved work.

## In flight when this was written (they report to session 301ae90d)
- **MTKR-306** (branch `mtkr-306-interest-kept-category`, worktree `.claude/worktrees/agent-a459d4a6cceb1ca8e`): built; independent review running. Waiting lines name their question, "fee on interest (tax withheld)" wording, kept edits lead after a CSV is added (MATCH-14.19, flagged as maybe controversial). Merge after the review.
- **MTKR-309**: merged as aecb10d4 (other tabs don't reload while they hold unsaved work; a held tab reloads by itself once its form is saved or closed; a tab without unsaved work reloads silently).

## Next, in order
1. Merge MTKR-306 and MTKR-309 after their reports and reviews; close both tickets.
2. **MTKR-312** (Major, Ready For Claude): saving an interest line while its fee question is open drops the fee part. Expected: refuse with the reason, no "To sort" fallback. Start it after 306 merges (same files). Import writes, so review it.
3. **MTKR-311** (Ready For Claude): the test harness advances the frozen clock on every dispatched event; find specs that fail alone.
4. **Refresh the archived answers** of two answered calls pages into `docs/artifacts/*/db/answers.json`:
   - "Ticket Batch Calls": https://claude.ai/artifact/B9nLNNW251ZYwyFLYbzQDE, folder `2026-12-13-ticket-batch-calls`;
   - "Savings Income Call": https://claude.ai/artifact/5zqcWC7mYTPU3P22H8D62f, folder `2026-12-14-savings-income-call`.

## Waiting for Pavel
- **MTKR-42:** skip (recommended) or build; the question is in its description.
- **MTKR-291:** category-less transactions, now also "drop To sort" (his words). Paused for his decision; the design pass was stopped before it started.
- **MTKR-296:** deleting unused pictures safely, A (sync repair, recommended) or B.
- **MTKR-294:** has two parents (MTKR-2 and MTKR-7); the tools can't remove one.
- **Push** of the local merges above.

## Pavel's import (in progress, his real data)
- He is importing real statements now. **report-samples/** is git-ignored; never print or commit values; counts only.
- His 10 interest rows saved before answering the fee question hold the net only. Recovery steps, given to him:
  1. Delete the 10.
  2. Discard, then add the CSV alone.
  3. Answer the fee question, tick the 10 "its transaction was deleted" lines, and Import selected.
  4. Then add the PDF and savings files.

## Lessons from this session (also in memory)
- Worktree-isolated agents can't run `merge-task.sh` in the main checkout; use a non-isolated merger per batch.
- The machine's load passes 30 with four builders on full suites, and gates time out. Keep three or four builders at once, and stop finished agents' background tasks.
- Pavel rejected an AskUserQuestion dialog with four diagnostic questions (he found the answer himself). Prefer one short question in chat, or none.
