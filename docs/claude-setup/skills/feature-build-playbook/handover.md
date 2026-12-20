# Handover template

Part of feature-build-playbook. A manager writes `<workspace>/handover-<n>.md` at a wave boundary, where `<n>` counts the build's handovers. It may also keep a draft current at each boundary as cheap insurance. Every slot is required: write "none" rather than leave one out. The next manager reads this file right after `manager-brief.md`.

## Before you write it

1. **No subagent is still running.** Subagents cannot be resumed from another session, so let each one finish its step and report, or stop it after it commits its work in progress on its branch. This includes the seam review, the docs pass and merge agents. A task may stay unmerged at the boundary only in that state; list it under §4, and the next manager starts a fresh agent from its last commit and its last report.
2. **No route is left only in the ledger.** A docs pass has written every ROUTE line into its task's plan section, and `grep -c '\[open\]' progress.md` prints 0.
3. **Fresh usage readings.** The readings were taken after an ordinary turn, not right after an advisor call or a 5-hour reset, since both have produced wrong readings.

4. **The snapshot is current.** Keep a draft current at wave boundaries; when you send it, list what changed since it was written. List the folder of review files and each area's open reviewer findings, since another session's subagents cannot be resumed. A push go-ahead from Pavel holds only in the session he gave it in, so the next manager asks once.

*Why:* the first Import handover left the newest routes only in the ledger, which cost the next manager an extra docs pass and two briefs extracted again. Another handover went out with two tasks built but not reviewed. In the 2026-12-09 run, a handover file was stale on a ticket when sent, and a new manager's push agent was refused because the go-ahead belonged to the earlier session.

---

# Handover <n>: from <session> (<date time>)

## 1. State
- Branch `<branch>` at `<hash>`.
- Gate at that hash: lint `<code>`, type-check `<code>`, tests `<code>` (`<count>` tests), build `<code>`; any check that did not run is "not run".

## 2. Read first
`manager-brief.md`, this file, then `progress.md` from `## Wave <n>`.

## 3. Done in this session
One line per task: `<task> <merge hash>` (rounds; any deferred minors or parked findings).

## 4. In flight
- Subagents running: **none** (required).
- Branches and worktrees not merged: `<branch>`, with `<task>` and its state (built / review r<n> / fix r<n>) and its last report path; or none.

## 5. Routes
`grep -c '\[open\]' progress.md` = **0** (required). If a route has to stay open, give the reason and the task it waits for.

## 6. Next
- The next wave's tasks and their models.
- Whether their briefs are cut, and at which hash.
- What can be pulled forward.

## 7. Calls and answers
- The calls pages, one per batch, each with its URL and whether Pavel has answered it.
- Open calls by slug, each with its state.
- The answers file: `answers.md` (its last entry's slug).

## 8. Usage
- `<ctx-usage.sh line, quoted>`
- 5-hour `<n> %`, resets `<time>`.
- 7-day `<n> %`, resets `<time>`.

## 9. The machine
- caffeinate: running or not, how it was started, and which session it dies with.
- The review server: its port, the commit it serves, how it was started and which session it dies with, and the restart command (memory note `restart-dev-server-before-review`).
- Browser databases Pavel must delete before he tries the branch, if any.

## 10. Lessons (at most five lines)
Only what the next manager would otherwise rediscover; rulings are already in `progress.md`.
