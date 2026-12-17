---
name: markdown-diagrams-mermaid
description: "Diagrams in moneytracker's .md docs are Mermaid fenced blocks; check they render before committing"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d22b91c1-bc22-49d9-b665-3c450b6d0317
  modified: 2026-10-27T10:20:58.963Z
---

Diagrams in the repo's Markdown docs are ```` ```mermaid ```` fenced blocks (GitHub renders them natively; IntelliJ's Markdown preview does too, with its Mermaid extension enabled). The user asked for diagrams in docs on 2026-10-27; the first ones are in `docs/plans/2026-10-26-sync-change-detection.md`.

**Why:** plain text that diffs well and needs no image files; both places the user reads docs render it.

**How to apply:** prefer `sequenceDiagram` for multi-device timelines and `flowchart` for decisions. Before committing, render them with the real library through the Playwright browser (see [[playwright-mcp-output-dir]]: `about:blank` + CDN import) and look at a screenshot — unconnected subgraphs get laid out in arbitrary order; an invisible link `a ~~~ b` fixes it. Avoid bare `<` / `>` and `;` in labels.
