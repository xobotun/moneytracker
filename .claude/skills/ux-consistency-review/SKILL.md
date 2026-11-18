---
name: ux-consistency-review
description: Black-box UX/UI review of the moneytracker app in the browser — a page, a feature (budgets, transactions, accounts, tags, settings…) or the whole app — checking that the same thing looks and behaves the same everywhere and matches CLAUDE.md's UI rules and the design docs, then publishing ranked findings on a triage page Pavel answers. Use it whenever Pavel asks to click through, review, audit, test as a user, or check UX/UI consistency, discrepancies, polish, phone vs desktop, or "how it feels", even if he does not say "consistency" or names only one page or dialog. Not for reviewing code or diffs (that is code-review).
---

# UX consistency review

Drive the running app as a user would, compare every page's way of doing the same job, and hand Pavel a ranked, evidenced list he can triage on one page. The app is a black box: open code only to find how to run it, never to decide what the UI does.

This skill grew out of the budgets review of 2026-11-18. Its steps are ordered the way that review should have gone; the "Why" lines say what went wrong without them.

## Two modes

- **Consistency mode** (the default, and the one for "across the app"): build a **pattern inventory** (how each page shows a transaction, money, a date, a dialog footer, an error, a picker, an info hint, a way back…) and report every divergence from the rule or the reference page. `references/patterns.md` lists the patterns, their rules and how to check them.
- **Feature mode** (a new or changed feature): check the feature against its design docs as well, then run the pattern checks on its pages. Still compare its patterns with the rest of the app.

*Why:* the budgets review checked one feature against its own design. Pavel's strongest reactions were all cross-page: a transaction shown differently in two places ("a major flaw"), the same widget in two orders, a text button that looked like plain text. None of those comes out of a feature-vs-design check unless you look sideways.

## Workflow

### 1. Set the scope and the yardstick before the first click

- Agree the scope in one question at most, asked with `AskUserQuestion` with pre-filled options and previews (memory "questions-prefilled-playback-in-preview"): which pages or areas, and whether the docs are the yardstick (Pavel chose "design docs first" last time; he expects the reviewer to know what was meant). Default when he says "the whole app": consistency mode over every page in the navigation (Transactions, Budgets, Accounts, Tags, Settings, plus their dialogs), one report.
- Read CLAUDE.md's "UI rules" yourself, and `references/patterns.md`.
- For feature mode, delegate the docs to an agent: "read `docs/plans/*<area>*` (design, decisions, follow-ups), the area's part of TASKS.md and CLAUDE.md's UI rules; do not open `src/`; write a user-facing spec: concepts, page and dialog map, what each shows and allows, states, phone vs desktop, derived values, 30–60 checks, what is deferred or a call left for Pavel, contradictions". It wrote a 500-line spec in about ten minutes last time.
- Until the yardstick exists, do setup only (step 2), not judgement.

*Why:* last time the clicking started before the spec arrived, so the first observations were made without knowing what was intended, and some were later re-judged.

### 2. Find the build and the data yourself

Follow `references/browser.md` → "Which browser" and "A server and a clean database": use the headless Edge server (`mcp__playwright-headless__*`) so nothing pops up on Pavel's screen; find the build under review and the server Pavel was shown (worktrees, running servers, the session that built it); look at the empty states; then load the demo data from Settings → Developer.

Ask Pavel only for what you cannot find, and leave his own Edge and its data alone.

*Why:* last time I asked Pavel which build and data to use; he had to send me to the implementer session, and the answer was two buttons in Settings.

### 3. Plan the coverage before clicking

Write `findings-draft.md` in the scratchpad with three parts:

1. **Coverage matrix:** rows = pages and dialogs (from the navigation, then every button that opens something); columns = states (empty, typical, over a limit, past, future, archived, error, refused save), widths (1440, 390), theme (light, dark), Hide amounts, keyboard. Tick cells as you go.
2. **Pattern inventory:** one row per pattern from `references/patterns.md`, one column per page; fill in what each page does.
3. **Findings:** append each one the moment you see it, with its screenshot name, the width and theme it was seen at, and the step to reproduce it.

Use the five-level scale (`references/patterns.md` §11: Blocker, Major, Moderate, Minor, Polish; Pavel liked it) and announce it exactly so in any question or preview before the review.

*Why:* last time the 62-check list arrived mid-run and nine flows were never tried (Unarchive, groups, saving a spread, transfers budgets, other period kinds…). The opening question promised four levels and the report used five. One finding ("Together" less than the sum) surfaced only because it was noted in passing.

### 4. Drive the app

- One `browser_run_code_unsafe` script per scenario: act, wait, screenshot, return `innerText` (`references/browser.md`). Last time single clicks against Pavel's own Edge tab hung whenever he switched to another app, and bringing the tab back pulled him out of Teams.
- Run `scripts/ux-probe.js` on every page at 1440 and 390 px, and in every dialog right after opening it and right after a refused Save. Copy its results into the pattern inventory. Its hits are leads; confirm each by eye.
- Then walk the matrix: every action on every page, every dialog's save, cancel, Escape and refusal paths, every list's empty and long states, date or period stepping past both ends, undo paths inside one script.
- Read a screenshot only when the claim is visual. Facts come from text and the probe.
- Record where each finding was seen and where it was not checked; a claim like "app-wide" needs a check or goes to "Not covered".
- Keep a list of every record you create or change.

### 5. Compare across pages

When the pages are walked, read the pattern inventory row by row. Every page that differs from the rule or from the reference page is a finding with `design: "inconsistent"` (or `contradicts` when it breaks a CLAUDE.md rule), naming the reference in `ref`. When two pages differ and neither is the reference, say which one should win and why.

Rate with the calibration in `references/patterns.md` §11: a dead end or a missing way back is at least Moderate; wrong totals or a silent failure is Major.

### 6. The report

Publish the triage page from `assets/report-template.html` following `references/report.md`: one JSON block per review, screenshots as WebP files, `db` capability, one read-back of the empty `answers` collection.

Every finding carries steps, what the screen showed, why it matters, a suggestion, where it was seen, the yardstick and a screenshot when the claim is visual. "Matched the design", "Not covered" and "Test data left behind" are part of the report, not an afterthought.

In the chat, give the link, the counts per severity, one line per finding that contradicts the rules or the design, the "Not covered" list and the leftover data. Do not paste the findings themselves.

### 7. After Pavel's triage

Read his answers (`references/report.md` → "Reading the answers back"), save the memories his comments ask for, and hand the review to the design session he names with the recipe for reading his comments. Do not fix anything unless he asks.

## Scale and cost

A whole-app pass is long: plan on the order of an hour of browser time per area. One browser server serves one agent at a time, so do not fan out browser agents on it; agents can work in parallel on the docs or the report data, or on a second headless server if Pavel adds one (`references/browser.md` → "Which browser"). For the whole app, one pattern-inventory pass over every page comes first; deep dives into single areas can follow as separate reports.

## What carried over well from the first run

Keep doing these; Pavel relied on them:

- Test data kept away from Pavel's own database (now: the headless browser's in-memory profile), and a list of everything changed.
- The five-level severity scale.
- The design-status chip on each finding, so contradictions, design-level suggestions, open calls and inconsistencies are filterable.
- The triage page itself: Pavel answered every finding on it, overrode severities in comments, and asked for memories there.
- Telling Pavel briefly what is happening while long browser work runs.
