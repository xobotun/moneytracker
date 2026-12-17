---
name: restart-dev-server-before-review
description: "After the last task of a run, restart the user's review dev server with `--force` (fresh Vite dep cache) before handing it over"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 4e40d564-b201-47b2-a418-a15cd7e42f72
  modified: 2026-10-31T13:42:54.674Z
---

After the last task of a run, and before telling Pavel the review server is ready, restart it with a fresh dependency cache: stop it, then `npm run dev -- --port <port> --strictPort --force`, and ask him to reload the tab.

**Why:** on 2026-10-31 agents started their own dev servers in the same worktree for browser checks; one rewrote the shared `node_modules/.vite/deps` while the long-running :5180 still served part of the old cache from memory. The page got two PrimeVue copies and every dialog (account, tag, icon, group, merge) rendered transparent, the Cash checkbox vanished, tabs and chips lost their styles. The code was fine; a fresh server was correct. Pavel chose this rule over a per-server cache dir ("it happened just once").

**How to apply:** make the `--force` restart part of every hand-off of a long-running review server in a worktree where agents ran their own `npm run dev`. If he reports unstyled PrimeVue components on a long-running server, suspect this first: compare with a fresh server before debugging the code. Related: [[playwright-mcp-output-dir]].
