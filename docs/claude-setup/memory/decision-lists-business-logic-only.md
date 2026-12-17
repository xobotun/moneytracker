---
name: decision-lists-business-logic-only
description: "Decision/ruling lists handed to Pavel hold only business-logic decisions, each labelled (sensible vs possibly controversial); no pure CSS/layout ones"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 64b651f3-a7d2-40a7-9a5e-9dae86fec04a
  modified: 2026-12-09T18:42:22.317Z
---

When handing Pavel a list of decisions made on his behalf (a rulings page, "calls to check", a veto list), include only decisions about business logic and behaviour: what the app counts, refuses, stores, says. Leave out pure CSS/layout decisions (dialog widths like "46 rem", breakpoints "768 to about 1050 px", track sizes, spacing). Give each kept decision a label saying whether it is a plain, sensible call or one that may be controversial, so he knows where to look first.

**Why:** Pavel, 2026-11-24, on the 54-item budgets build rulings page: "next time, please do not show pure css decisions, such as 'The Spread and Count-in dialogs are made wide enough (46 rem)', 'widths from 768 to about 1050 px', and similar ones. Show only decisions on business-logic; and also assign labels to them if they make sense, or they may be controversial." He then accepted all 54.

**How to apply:** when building such a list (page or terminal), filter out layout-only rulings first, then tag each remaining one (e.g. "sensible" / "may be controversial"). Process rulings (dispatch, review routing) stay out or collapsed. On a page, keep the roomier one-card-per-decision layout (the first rulings page, artifact 7SPkDUVk1mLHuTtUKcgJdz), not a dense hairline list, and group the decisions by subject (Archive, Starting a new period, History…): Pavel, after seeing both, "The previous decisions design was better, honestly. Still, I appreciate the grouping." Pairs with [[design-review-html-answer-boxes]] and [[write-standalone-sentences]].

**Which calls reach Pavel at all (2026-12-09):** this note says how a list looks; the global `~/.claude/CLAUDE.md` section "Calls: bring the user only what is genuinely uncertain" says what goes on it. That means blockers and major calls, medium business-logic calls and departures from the design, added after review to an HTML page, with a new page for each new batch (never appended to a page he has answered). Silence while he is away is not an answer. Minor and "sensible" calls stay in the plan or ledger and stand unanswered. The Import build recorded 567 calls in its plans; Pavel confirmed 12, and a page of 100 got no answers in six days.
