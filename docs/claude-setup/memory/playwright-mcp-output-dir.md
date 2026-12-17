---
name: playwright-mcp-output-dir
description: "The Playwright MCP browser writes snapshots/screenshots into the repo root .playwright-mcp/ (git-ignored since 2026-10-28)"
metadata:
  node_type: memory
  type: reference
  originSessionId: f584f494-2cfe-4b96-bfbd-a746bba0be73
  modified: 2026-10-27T10:20:54.953Z
---

The Playwright MCP plugin saves every page snapshot, console log and screenshot under `.playwright-mcp/` in the moneytracker repo root; it refuses paths outside the repo (the scratchpad is rejected). A screenshot given a bare filename (`rates.png`) lands in the repo root itself, not in that folder — pass `.playwright-mcp/<name>.png`. Since 2026-10-28 the folder is in `.gitignore` (so is `.claude/worktrees/`, where agents check out worktrees). Removing it still needs the user's OK (`rm` is ask-gated); it grows to tens of MB over a session.

It also blocks `file://` URLs. To render something without the dev server (e.g. checking Mermaid diagrams), navigate to `about:blank` and `browser_evaluate` an async function that `import()`s the library from cdn.jsdelivr.net and writes into `document.body`.

Its browser profile keeps IndexedDB per origin across sessions: after editing a migration in place, delete the `moneytracker` IndexedDB in that browser before driving the app. The app's open connection blocks the delete, so run it from a same-origin page that doesn't open the database (e.g. navigate to `http://localhost:5199/package.json`), and close any second app tab first.
