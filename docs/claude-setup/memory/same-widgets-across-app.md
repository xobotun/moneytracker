---
name: same-widgets-across-app
description: "Pavel wants one widget per job app-wide (same picker, same order, same hint icon); new reusable bits become shared components"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 25c9c131-ce22-46b3-ab25-9f9b9306f339
  modified: 2026-11-18T12:20:32.937Z
---

Use the same widget for the same job everywhere in the app: the same colour and icon pickers in the same order, the same info hint, the same toggle. When a page needs something new that other pages will need too, build it as a shared component instead of a one-off.

**Why:** in the budgets UX review (2026-11-18) the group dialog showed Icon above Colour without a custom colour picker, and the budget dialog showed Colour above Icon with one. Pavel: "Try to use the same widgets across the app, add it as a memory." In the same review he asked for a reusable "(i)" info widget "to be reused app-wide" and a reusable two-word toggle (e.g. "when"/"not") instead of a bare "not" switch.

**How to apply:** before adding a picker, hint, toggle or row to a page, look for the existing one (Accounts, Tags, transaction dialog) and reuse it; when two dialogs differ, align them. Related: [[transactions-look-uniform]], [[clickable-must-look-clickable]].
