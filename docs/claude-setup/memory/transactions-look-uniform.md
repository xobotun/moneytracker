---
name: transactions-look-uniform
description: "A transaction must look the same everywhere (Transactions page, budget pages, pickers, dialogs) — same row, same label, same converted amount"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 25c9c131-ce22-46b3-ab25-9f9b9306f339
  modified: 2026-11-18T12:20:37.623Z
---

Show a transaction the same way wherever it appears: the Transactions page's row format is the reference for a budget's transaction list, the "Count a transaction in…" picker, the Spread dialog's header and any future list. Same label (the budgets Spread dialog said "Dinner" for a row the list called "Demo Corner Cafe"), same category line, same converted "≈ €" amount.

**Why:** Pavel, budgets UX review 2026-11-18: "In my eyes, that's a major flaw here. We need to show transactions as uniformly across the app as we can. Please save it somewhere as a memory." He also asked for the Transactions page's filter to be reused in the count-in picker, and for a budget page's rows to "use the same format of rows … that we use on the 'transactions' page".

**How to apply:** render transaction rows and labels through the Transactions page's shared row component (extract it if it is page-local) rather than a new layout; a dialog that names a transaction uses the same label as the row it was opened from. Related: [[same-widgets-across-app]].
