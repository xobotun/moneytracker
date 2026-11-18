# Driving the app in the browser

Everything here was learned while driving the budgets review on 2026-11-18; each item cost real time when it was missing.

## Which browser

**Use a headless Edge in the background.** Pavel works in other apps while the review runs; the extension browser below drives his own Edge window, and bringing its tab to the front pulled him out of Teams mid-message (2026-11-18). A headless Edge has no window, cannot steal focus and never goes "hidden".

- **`mcp__playwright-headless__*`** (preferred): a second Playwright MCP server, `npx -y @playwright/mcp@0.0.85 --headless --browser msedge --isolated --viewport-size 1440x900`. `--isolated` keeps the profile in memory, so every session starts with an empty IndexedDB at any origin: no stale database after a migration edit, no risk to Pavel's data, demo data loaded fresh each time. If its tools are missing, ask Pavel to add it (`claude mcp add --scope user playwright-headless -- npx -y @playwright/mcp@0.0.85 --headless --browser msedge --isolated --viewport-size 1440x900`, then `/mcp` or a new session). Checked 2026-11-18 with the repo's Playwright 1.58.2: headless Edge 157 loads the app, wa-sqlite and IndexedDB work, the demo buttons fill it, dialogs render; screenshots look the same as headed ones.
- `mcp__playwright__*` is the user-level server configured as `@playwright/mcp --extension --browser msedge --profile-dir-name Default`: it drives **Pavel's own Edge window and profile**. Use it only when he asks to watch, and never call `bringToFront` while he may be typing elsewhere. His IndexedDB for `localhost:<port>` is his real dev data; do not load demo data or create test records there.
- `mcp__plugin_playwright_playwright__*` comes from the Playwright plugin, configured as plain `@playwright/mcp@latest` with no flags (checked in its `.mcp.json`, 2026-11-18): a headed Chrome window of its own. Not needed when the headless server exists.
- Only one agent per browser server at a time; a second agent working in parallel needs a second server.
- Both refuse `file://` URLs. To preview a local HTML file, serve its folder: `python3 -m http.server <port> --bind 127.0.0.1` (run it in the background), then stop it with `pkill -f "http.server <port>"`. A local preview shows mojibake ("Â·") because Python sends no charset; the published artifact has one.

## A server and a clean database

1. Find what Pavel was shown before asking him: `git worktree list`, `git branch --sort=-committerdate`, the running servers (`lsof -nP -iTCP -sTCP:LISTEN | grep node`, then `lsof -a -p <pid> -d cwd` for each server's folder), and `ListAgents` for the session that built it (ask it how it got its data).
2. Prefer the server that is already running for the build under review. Starting a second Vite server in the same worktree can rewrite the shared `node_modules/.vite/deps` and break the first one (memory "restart-dev-server-before-review"). A worktree whose `node_modules` is a symlink cannot load wa-sqlite's wasm (heard from the implementer session on 2026-11-18, not checked); use one with real `node_modules`.
3. In the headless browser any origin starts empty. In the extension browser, open the server as **`http://[::1]:<port>`**: another origin, so another IndexedDB, empty, with no new server. Vite listens on `[::1]`; `127.0.0.1:<port>` does not connect (checked with `curl`, 2026-11-18).
4. Look at the empty first-run state now, before loading data.
5. Demo data (development builds only): Settings → Developer → "Add demo transactions", then "Add demo budgets" (the budgets use the demo categories). It adds 300 transactions and 6 budgets with groups, an envelope, a trip and an income budget.

## One script per scenario

Do not click step by step. Write each scenario as **one** `browser_run_code_unsafe` script that acts, waits, screenshots and returns text. It is several times faster than single tool calls and keeps short-lived UI (a 10-second Undo toast) inside one call.

In the extension browser only: when Pavel's Edge tab is not in front (`document.visibilityState === "hidden"`), every click waits for "visible, enabled and stable" until it times out after 5 s, because hidden tabs run no animation frames. `page.bringToFront()` fixes that but steals his focus, which is why the headless server is preferred.

```js
async (page) => {
  await page.goto('http://localhost:5180/budgets/<id>');
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Edit Demo Food' }).click();
  const d = page.getByRole('dialog');
  await d.getByRole('textbox', { name: 'Name', exact: true }).fill('');
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: '.playwright-mcp/ux-NN-what.png' });
  return await d.innerText();
}
```

## Facts about this app's DOM

- The page scrolls inside `<main>`, not the window: `fullPage` screenshots show only the first screen. Scroll with `document.querySelector('main').scrollTop = …`, and a dialog's body with `.p-dialog-content`.
- Every action has an `aria-label` naming its target ("Edit Demo Food", "Move Demo Eating out down", "Count Coffee tip again"), so `getByRole('button', { name })` is the reliable selector. Labels change with state (Leave out → "Count <name> again").
- Faint (derived) values are faint through `opacity` on an ancestor, not colour: multiply the opacities up the tree, and read the `title` of the nearest `[title]` ancestor for the source.
- Dialogs are `role="dialog"`; nested dialogs stack, so `getByRole('dialog').last()` is the top one.
- The search box in pickers is a `placeholder="Search"` input without a textbox name; use `getByPlaceholder('Search')`.

## The probe

`scripts/ux-probe.js` summarises a page (or the open dialog) as JSON: overflow at the current width, headings, buttons (primary, icon-only, unnamed, plain-text lookalikes, links without a cue), pointer-cursor elements that are not controls, unnamed fields, faint values with and without a source, date and money format samples (input values included), and for an open dialog its last three buttons, whether its errors and first invalid field are in view, and where focus is.

`browser_run_code_unsafe` cannot read local files (no `require`, no `import()`), so serve the skill folder and fetch the script through Playwright's own request context, which has no CORS limits:

```bash
cd .claude/skills/ux-consistency-review && python3 -m http.server 5298 --bind 127.0.0.1   # in the background
```
```js
async (page) => {
  const src = await (await page.request.get('http://127.0.0.1:5298/scripts/ux-probe.js')).text();
  const out = {};
  for (const u of ['/transactions', '/budgets', '/accounts', '/tags']) {
    await page.goto('http://localhost:5180' + u);
    await page.waitForTimeout(1500);
    out[u] = await page.evaluate('(' + src + '\n)()');   // wrap: a bare function string is not called
  }
  return JSON.stringify(out);
}
```

Run it at 1440 px and again at 390 px (`page.setViewportSize`), and inside each dialog right after opening it and right after a refused Save. It is a heuristic: it cannot see click handlers, hover-only states, animations, or whether a value is *meant* to be derived. Treat each hit as a lead to confirm by eye, and an empty list as no evidence either way: `pointerNonButtons` came back empty on every page tried, which proves little. Verified on 2026-11-18: it caught the budget History dates that look like plain text, the out-of-view name error with focus left on Save, the footer order, the ISO date field, and one "3 Nov" among "Nov 18" dates on the Transactions page; on the Transactions page it raised no false alarms.

## Screenshots

- Save to `.playwright-mcp/ux-NN-<what>.png` (a bare filename lands in the repo root). Number them in the order taken; the report cites them by name.
- Read a screenshot into the conversation only when the claim is visual (layout, colour, overlap, something the text cannot show). Use `innerText`, the accessibility snapshot or the probe for facts; images are expensive context.
- For the report, convert the cited ones to WebP in the scratchpad: `cwebp -quiet -q 78 in.png -o shots/NN-what.webp` (about 30 KB each).

## Other checks worth scripting

- **Hide amounts leak:** turn it on in Settings, then on each page `[...document.querySelectorAll('main [title], main [aria-label]')]` filtered by `/\d+[.,]\d\d/` must be empty.
- **Dark mode:** Settings → Dark mode switch; screenshot each page and one dialog.
- **Keyboard:** focus a button, press Enter, then Escape; `document.activeElement` should be the opener again.
- **Restore Pavel's view** (extension browser only): after resizing, set the viewport back to 1440×900; turn Hide amounts and dark mode back off if you turned them on.
