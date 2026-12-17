---
name: delegate-mechanical-edits
description: "In moneytracker, hand mechanical multi-file edits (schema column ripple, test expectation updates, docs) to a subagent; keep the main thread for decisions"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 1f80082e-e32f-4075-9614-a65419fa458d
  modified: 2026-11-29T16:09:44.985Z
---

Spawn an agent for mechanical, many-file edits — adding a column through migration/types/repository/sync descriptors/tests, updating test expectations, docs and TASKS write-ups — instead of doing them inline with long sed/perl chains.

**Why:** the user said (2026-10-28) such edits "pollute the context too much, without bringing too much value on the product's vision"; they want the main conversation to stay on product decisions.

**How to apply:** decide the design in the main thread, then brief a general-purpose agent with the exact spec (files, names, semantics, tests to add, commit message, checks to run: `npm run test:unit -- --run`, `npm run type-check`, `npm run lint`, `npm run format`). Review its report and spot-check the diff rather than re-reading every file. Small one-file edits can stay inline. Pairs with [[proceed-and-let-user-flag]].

**Root sessions use smaller models for routine work (2026-11-29):** in a brainstormer or manager session, running the gate, investigating a failing check, git chores, dev servers and browser checks go to an agent with `model: "sonnet"`, never done inline. Pavel stopped `budget-import-brainstormer` mid-investigation of an ESLint crash: "please ask a Sonnet agent to do the routine stuff for you." Also written as a global rule in `~/.claude/CLAUDE.md`.

**Manager sessions go further (2026-11-14):** when a session is set up as a manager/team lead (e.g. "budgets-implementer-manager"), the user said "Please use agents to do stuff, not yourself" after I started reading code and writing the contract and plan inline. He then clarified: preparatory steps for the agents (a shared contract they all build on, a brief) are fine; the point is to keep the manager's context free for the tasks to come. So agents write the plans, code, reviews and docs; the main thread decides, prepares, briefs, merges and reports, and avoids reading large files or diffs itself.
