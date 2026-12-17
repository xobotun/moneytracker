---
name: search-web-before-profiling
description: "When a tool breaks (crash, OOM, odd error), search the web for the exact error first; profile or read heap dumps only if that finds nothing"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 875c3c80-6afa-4e6e-b3a9-99d7052161ee
  modified: 2026-11-29T16:29:52.472Z
---

When a tool or library breaks — ESLint dying with "JavaScript heap out of memory", a build crash, an odd error — first search the web for the exact error text plus the tool's name and versions (a known bug, config pitfall or fixed release is the usual cause). Profile, bisect or read heap dumps only when the search turns up nothing relevant.

**Why:** Pavel, 2026-11-29, while an ESLint out-of-memory crash on `main` was being investigated: "try googling broken stuff before trying to profile and sifting through heap dumps." Also in `~/.claude/CLAUDE.md` as a global rule.
**Never search company- or project-specific identifiers** (Pavel, 2026-11-29: "do not google for company and project-specific identifiers"): no company, product, project, repository, branch, ticket or person names, internal paths or hostnames, project file names or data values in a query — only the generic error text and public tools with versions.

**How to apply:** put "search the web for the error first, generic terms only" as step 1 in any brief to an agent that investigates a failure. Pairs with [[delegate-mechanical-edits]].
