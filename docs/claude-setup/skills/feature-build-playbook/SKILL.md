---
name: feature-build-playbook
description: Use when a feature is too big for one session and is designed, planned and built by several Claude sessions and many subagents - a session named brainstormer, manager, lead or orchestrator; plans split into waves of parallel tasks; writing a GO message, a manager brief, a handover or a build ledger; or taking over a build from another manager.
---

# Feature build playbook

A **brainstormer** session designs the feature with Pavel and writes the plans. **Manager** sessions run the plans in waves of implementer, test-writer, reviewer, fixer, merge and docs agents, and each hands over to the next at a wave boundary, and only once its context is over 90 % (memory `manager-context-handover`). Each rule names the incident from the Import build that it prevents. That build used 4 sessions and 188 subagents, and needed 55 fix rounds over 43 tasks.

**REQUIRED:** superpowers:writing-plans and superpowers:subagent-driven-development (SDD: the task loop, fix loop and ledger). This skill wins where they differ; see the table at the end.

**Not repeated here:**
- The global `~/.claude/CLAUDE.md` sections (read the file itself; a session's own copy may be older) "Delegate routine work when your role is a big one", "Top-level sessions: launch subagents, as many in parallel as the work allows" and "Calls: bring the user only what is genuinely uncertain, on a page".
- The memory notes `manager-context-handover`, `pause-at-plan-usage`, `delegate-mechanical-edits`, `design-review-html-answer-boxes`, `decision-lists-business-logic-only`, `proceed-and-let-user-flag` and `restart-dev-server-before-review`. For moneytracker they are in `~/.claude/projects/-Users-pavel-maminov-work-playground-moneytracker/memory/`.

**Project tools** (a gate command, a merge script, SDD wrappers, `ctx-usage.sh --tasks`): see "Project tools" in `manager-brief.md`, which also gives the manual way for each.

## 1. Before the GO (brainstormer)

- **The design answers `design-checklist.md`.** *Why:* the second database, the files kept on the device and the Android share arrived after Task 1 merged, so Task 2 was re-specified twice. Two open tabs were never designed and caused the worst bugs of the final review.
- **Run `preflight.md` before the GO, against the code and CLAUDE.md, starting with this skill's `scripts/wave-overlaps.mjs`.** Only blocking and important findings get a plan edit; minor ones become ROUTE lines. *Why:* the plans were checked only against the design. The scan, run beside Task 1, found 50 problems (5 blocking) and cost Task 1 an extra round. About 104 of its 154 rows were same-wave overlaps that a script can list.
- **Follow the house rules; ask instead of inferring.** *Why:* an inferred "the app holds real data" put "new migrations only" into the design, against CLAUDE.md.
- **A call's options say what stays the same,** with one example per case the option changes. *Why:* in the 2026-12-09 pipeline run, a calls page worded a narrow change as a wide one, and the answer was misread (2026-12-20 pipeline retro).
- **Keep:** design review pages with examples, an intro per screen and three picks (memory note `design-review-html-answer-boxes`). *Why:* a first round of abstract calls had to be asked again with examples.

## 2. Planning (details and the model table: `planning.md`)

- **Rule-heavy tasks get a decision table.** *Why:* five tasks took 18 of the 55 fix rounds, closing holes that earlier fixes opened.
- **Before the first page task, walk the store contract screen by screen,** and brief the store task from it. *Why:* store gaps came one at a time. Two store tasks were added mid-build, and four page tasks waited 1.5 hours.
- **The first page task ships a removable, dev-only UI harness.** *Why:* 8 page tasks reported their browser check "not run" because their screen could not be reached yet.
- **Once the core module merges, add a property test of its invariants,** and every later task runs it. *Why:* the final review's one-tab bugs were the kind a random sequence finds in minutes.
- **Mark each task's model:** Sonnet by default; Opus for rule-heavy implementers and for seam reviews. A local model is worth a trial for lookups. Sonnet suffices for task reviews of UI and store branches; Opus stays for import writes, money, sync and seams. *Why:* 16 Opus implementers used 36 % of all input tokens; Sonnet reviewers found important issues on UI and store tickets in the December pipeline runs.
- **For a data-merging feature with real data at hand, the last tasks are a counts-only acceptance run and a screen check** of the page's words over one line of each outcome kind (`planning.md`). *Why:* in the MoneyLover build (2026-12-19), the acceptance run found two problems that no synthetic or property test had found.
- **Every plan ends with a final whole-build review (Opus) and a browser pass over the newest UI, after all fix rounds.** *Why:* in the MoneyLover build, the final review found a wrong write and a critical bug in code that four unreviewed fix rounds had changed.

## 3. Running waves (manager)

Each task goes through an implementer, a test-writer, a reviewer, the fix loop and a merge. The agents follow `implementer-rules.md` and `reviewer-rules.md`, copied into the workspace.

- **Tasks that share files or interfaces get named agents, a contract in their briefs, and SendMessage routes.** *Why:* siblings changed interfaces under each other's reviews.
- **Implementers and fixers run type-check plus the affected tests; the gate runs once, at merge.** Only a change to shared code (a store, a shared component, a test helper, the data or sync layers) earns one full-suite run before review. *Why:* the full run happened 3 to 5 times per task, and the load made tests flaky; in December 2026 full suites from 4 to 7 agents pushed the load to 25 to 40 and timed out gates.
- **A test-writer follows each implementer** and adds the missed tests (Pavel's request).
- **Reviewers are Sonnet with at least one probe each; the reviewer of a task on a seam between big chunks is Opus.** *Why:* diff-only Sonnet reviews approved 3 tasks that then needed a fix round; Opus probes found the structural holes.
- **After a wave merges two or more tasks into one module, run an Opus seam review** of the module, and re-read its deferred minors there. *Why:* all 4 important final-review findings sat at seams, and the worst one's root had been deferred as a minor two days earlier.
- **A fix round that changes behaviour gets a scoped re-review by the same reviewer before the merge;** a words-only fix does not. *Why:* in the MoneyLover build, four fix rounds merged without one, and the final review found issues in exactly those areas; the re-review that did run caught a critical bug before merge.
- **A defect that a final check finds on a path the user cannot avoid (startup, update, reload, sync, an import's write) is fixed before the push, or reported to Pavel instead of pushing;** only cosmetic findings wait in the backlog. *Why:* a "Reload does nothing on a first visit" defect was filed as backlog and pushed, and Pavel hit it in production within an hour.
- **Fixers list the other paths their change reaches and test each one.** *Why:* fix rounds kept opening neighbouring holes.
- **Reviewers write their report to a file and reply in 12 lines at most.** *Why:* 19 full reviews of 3 to 6 KB each filled one manager's context.
- **When a test fails at the merge gate, run it alone on the branch and on the base before anything else.** *Why:* another task's test race sent a sound task back to review.
- **Keep doing these**, each of which worked in the Import build:
  - Resume the original reviewer for scoped re-reviews, with its own probes: it caught every case of a fix opening a sibling path.
  - Pull independent tasks forward: three tasks started early kept agents busy while dependent ones waited.
  - Split a page task's fix round into part A now and part B after the store task merges, with the store contract (typed errors, returned stamps) pinned in the store task's brief: the wait cost no wall-clock time.
  - Run a docs pass per wave that writes the ROUTE lines into the plan: it kept every brief single-source.
  - Build side features on their own branch: balance corrections took about an hour beside the design.
  - Merge the dependency-adding task last, installing additively and checking for missing packages afterwards: it never broke a gate.

## 4. Manager sessions

- **One standing `manager-brief.md`; a GO is only state and pointers.** *Why:* GOs repeated 1.5 KB of rules three times.
- **A manager's message to Pavel at the end of a turn is a line or two:** what changed, what's next, and what needs him; detail stays in `progress.md`, and a milestone gets a short summary (`ledger-format.md`). *Why:* on 2026-12-20 Pavel said managers wrote as if he watched the chat all the time; he does not.
- **Status between sessions is one line (`ledger-format.md`).** *Why:* 54 long status messages went back and forth for about 30 agent runs, and status per event cost one manager 22 context points in 2.5 hours.
- **`progress.md` holds rulings, ROUTE lines, verdicts, merges and each task's tokens per wave; `events.md` holds the rest.** *Why:* the single ledger took 41 appends in 3 hours and reached 190 KB.
- **Every wave status ends with the context, 5-hour and 7-day readings, and no Opus wave starts that the 5-hour window cannot finish.** *Why:* two Opus tasks started at 97 % of the 5-hour window, the pipeline idled 40 minutes, and Pavel asked for the numbers three times.
- **Reviews and reports go to files; a cheap agent appends the ledger lines from them.** *Why:* one manager reached about 85 % context mostly from per-event appends and relayed reports.
- **Hand over with `handover.md` at a wave boundary, once every route is in the plan and no subagent is running.** *Why:* subagents cannot be resumed from another session, and routes left in the ledger cost a docs pass and two re-cut briefs.
- **Keep one answers file, and give calls stable slugs.** *Why:* answers arriving through two channels drifted, and renumbered calls cost a relabel commit.
- **Check an agent's claim with one grep or probe before acting on it or relaying it.** *Why:* an unchecked "the card digits are real" caused a rename across the code, the design and both plans.

## Where this overrides SDD

| SDD | Here |
|---|---|
| No parallel implementers | Parallel within a wave, one worktree each |
| The controller scans before Task 1 | The brainstormer scans before the GO |
| The broad review only at the end | Plus seam reviews after waves |
| The reviewer is read-only and reads the diff | At least one probe, under the scratchpad |
| The reviewer's final message is the report | The report goes to a file; the reply is 12 lines at most |
| The implementer runs the full suite | Type-check and the affected tests (one full run only for shared code); the gate runs at merge |
| Delete the workspace at the finish | Keep it; Pavel reads it |
