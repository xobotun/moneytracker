---
name: playwright-edge-extension-browser
description: "The `mcp__playwright__*` server drives Pavel's real Edge and steals his focus; prefer a headless Edge MCP server for browser work"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 25c9c131-ce22-46b3-ab25-9f9b9306f339
  modified: 2026-11-18T15:50:10.814Z
---

The user-level `playwright` MCP server (`mcp__playwright__*`) runs `@playwright/mcp --extension --browser msedge --profile-dir-name Default`: it drives Pavel's own Edge window and profile, not a throwaway browser (checked in ~/.claude.json, 2026-11-18). His IndexedDB for `localhost:<port>` is his real dev data.

**Why:** during the budgets UX review (2026-11-18) the tab kept going hidden when Pavel switched apps, so clicks hung; `bringToFront` fixed that but pulled his window forward while he was typing to colleagues in Teams ("it was interrupting me writing messages to my colleagues"). He asked whether browser sessions can run in the background.

**How to apply:**
- For browser work, prefer a headless Edge server: `npx -y @playwright/mcp@0.0.85 --headless --browser msedge --isolated --viewport-size 1440x900` (suggested name `playwright-headless`). Checked the same day with the repo's Playwright 1.58.2: headless Edge 157 runs the app, IndexedDB and the demo-data buttons work, no window appears; `--isolated` gives an empty database every session. If it is not configured, offer the `claude mcp add --scope user playwright-headless -- …` command.
- Use the extension browser only when Pavel wants to watch, and never call `bringToFront` there while he may be working elsewhere.
- Subagents never use the Playwright MCP tools (`mcp__playwright__*`, `mcp__plugin_playwright_playwright__*`). Pavel, 2026-11-18, while browser-pass agents ran: "Something is constantly taking control of my screen. Tell agents to use their own playwright browser". Every dispatch with a browser step says: drive your own headless Chromium through a Node script using the repo's `playwright` package (`npx playwright install chromium` if missing), screenshots via `page.screenshot`.
- In the extension browser, `http://[::1]:<port>` is a separate origin with an empty database (Vite listens on `[::1]`; `127.0.0.1` does not connect).
- Demo data: Settings → Developer (dev builds only) → "Add demo transactions", then "Add demo budgets".
- Both servers refuse `file://`, like [[playwright-mcp-output-dir]]; serve a local HTML file with `python3 -m http.server` to preview it.
