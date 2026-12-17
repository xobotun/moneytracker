---
name: proceed-and-let-user-flag
description: "For UI/feature work in moneytracker, the user prefers I decide details and build; they flag what's wrong afterwards"
metadata:
  node_type: memory
  type: feedback
  originSessionId: f584f494-2cfe-4b96-bfbd-a746bba0be73
  modified: 2026-11-24T14:31:49.794Z
---

When the user hands over a feature ("decide for yourself", "just proceed"), make the detail calls, build, and report the calls made — don't run long question rounds or offer mockups. They answer genuine data-model questions briefly, then say "just proceed, I'll tell if anything is sufficiently wrong".

**Why:** declined the visual-companion mockups and multi-round brainstorming (2026-10-25, accounts grouping); gives feedback in short batches while I work, often mid-turn.

**How to apply:** ask only questions whose answer changes the data model or what gets built; list the calls you made in the final report so they can veto. Expect mid-turn messages and fold them in. Never block a clear request on one ambiguous word: start the unambiguous part (dispatch the agents) first, then ask about the rest in the same turn, or pick the likeliest reading and say so. Pavel, 2026-11-24, after a manager session asked about "a page view" before spawning anything: "Really, you've stuck on the question and didn't do anything? :/" (he had meant "dial view").
