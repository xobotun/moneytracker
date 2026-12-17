---
name: budget-history-unambiguous
description: "Budget histories should record enough to tell apart what happened (who/when decided), but never a full audit log"
metadata:
  node_type: memory
  type: feedback
  originSessionId: ed997f58-7c4a-4e7d-9174-1bd2b23bcb73
  modified: 2026-12-11T18:09:59.833Z
---

When stored budget data cannot tell two different user actions apart (the early-salary case: a "from the next period" choice saved before a restart vs. one chosen from the restart's period stored identically), add the smallest marker to the history entry that removes the ambiguity, rather than a refusal or a stated limit. Pavel, 2026-12-11, choosing option C on the "Early salary entered late" page: "Please track all changes and user/non-user decisions – I mean, we already have git history, so we're already tracking a lot of things – but if something needs to be added to make the history less ambigious, please add it. Maybe for this case, maybe for some others – just don't make a full-fledged audit log."

**Why:** he wants to be able to understand afterwards what went wrong; ambiguous stored data forced three fix rounds of refusals and limits in the stories build's A2 task.

**How to apply:** when a design or fix meets data that cannot be told apart, propose a minimal stored marker (a field on the history entry) first; keep it to what a rule needs, never a log of every change. Markers must survive every history writer (repositories, tag merges, repairs) and sync, never stamp device-local values, and never make a no-op save write. Related: [[decision-lists-business-logic-only]].
