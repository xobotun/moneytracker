---
name: clickable-must-look-clickable
description: "A text-style Button that renders like plain text (budget History dates) breaks the \"clickable looks clickable\" rule; Pavel restated it 2026-11-18"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 25c9c131-ce22-46b3-ab25-9f9b9306f339
  modified: 2026-11-18T12:20:41.677Z
---

CLAUDE.md's UI rule "Clickable things look clickable" is not met just by using a PrimeVue `Button`: a `text` + `secondary` button with no icon, underline or hover cue reads as plain text. On a budget's page, each History row's date is such a button (it opens that period) and looks like a plain label.

**Why:** Pavel, budgets UX review 2026-11-18: "please make all clickable elements shown as clickable, make it a memory."

**How to apply:** for navigation inside text or tables, give the element link styling (accent colour or underline) or a visible chevron/icon, not only a hover background; check this in the browser pass. Related: [[same-widgets-across-app]].
