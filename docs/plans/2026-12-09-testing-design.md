# Testing: goals and approach

**Status:** goals agreed on 2026-12-09 in the session `ux-test-brainstormer`.

- **Phase 1, the catalogue of user stories (`docs/stories/`):** Pavel asked for it; done and merged on 2026-12-09.
- **Phase 2, the comparison with the tests and the code (`docs/stories/coverage/`):** done on 2026-12-10 under Pavel's "please continue until 7d period is 60% used", not an explicit approval of phase 2.
- **Phases 3 to 7:** Claude's proposals. Pavel has not approved them; the night report asks him (§7).

## 1. Why: Pavel's words

**Pavel, 2026-12-09:** "I need you to think about how we should go with testing. We already have a big app, and I want to have unit tests and maybe more. Figure out what we need to ensure that we have correct (from the product point of view) user stories implemented correctly.

I'd say something "figure out use cases", "figure out stories", "then figure out matrix of what can be tested" – and implement those test.

But is that approach right?"

**Pavel, 2026-12-09, later:** "What are the best pratcices? And what do I even want to achieve?"

**Pavel, 2026-12-09, after the survey below:** "I think I agree with you, I want a better way of writing tests that we have now. I want them to be more structured, if that is applicable. On this hand, I want to increase robustness of the existing tests that they cover the existing behaviour; and to have some kind of regression testing support, so that when something is added/changed, it doesn't break the existing code (or we conciously modify tests. The goal is to notice that the behaviour is changed)

However, I also want to have a pass at the UX level. I want the agents to sweep over UI and try to do operations on it – and see if what's happening is the expected thing. And also to make the UI be cohesive. I.e. transaction list has row items – and if transactions are shown elsewhere, I would like to have them rendered in a similar way, not in a new one. So, a uniformity in UI approaches."

**Pavel, 2026-12-09, on the summary in §2:** "Please document what the goal is (I like your "What I understood" section) for other agents/sessions to be aware of what's going on (or was going on). And yeah, spawn agents to make a catalogue of the stories! Add the note somewhere in the project that we have this catalogue of stories, so that new stories will be added to there."

**Pavel, 2026-12-09, adding the time-zones area (`TZ`, `docs/stories/time-zones.md`):** "Also, I have neglected to check how the app works with timezones. Please add another area with a "TZ" prefix (actually, feel free to make two or four or five letter prefixes, if they reflect the area better. SYNC over SYN, RATES/RATE over RAT, etc.). I want this TZ area to have logic related to timezones.

I.e. the app should still be showing the same data regardless of what timezone I added it or I currently am. I think. I am not sure.
For example, if bought a sandwich at the airport at 1:00 on 15th in Tbilisi on my flight back to Berlin (3 hour difference), it should be still accounted for 1:00 local time, not at 22:00 at Berlin time on 14th. I was in Tbilisi at that moment. And budgets should show my expenditure on the 15th day of the month, not on 14th.

...but if there's an override, it should respect the override, not the natural order of things."

## 2. The goal (Claude's summary, which Pavel liked)

Pavel wants two things, and both rest on knowing what the app is supposed to do.

1. **Tests he can trust as a safety net.** They follow one clear structure, they really check the behaviour the app has today, and when a change alters behaviour, someone notices. Either it is a break, or the tests are changed on purpose and the change is recorded as a decision. A test quietly edited until it passes again must not happen.
2. **A UX pass by agents.** Agents drive the UI, perform operations and check that the result is the expected one. The same thing is shown the same way everywhere: a transaction looks like the Transactions row wherever it appears.

Unit tests answer "does this function do what its author meant?" Pavel's question is "does the app do what I decided?" Four goals sit under it:

- **Built as decided:** every ruling in the decisions and design docs holds in the running app.
- **Wired together:** each piece can be right on its own while the page connects them wrongly.
- **Features don't break each other:** import, budgets, corrections and sync all touch the same transactions.
- **Money data is safe:** balances, sync convergence, migrations, and importing twice giving the same result as importing once.

A coverage percentage is not a goal. Pavel's own clicking through the app stays: it finds what "feels wrong", and no test can.

## 3. Where we started (2026-12-09)

The counts are approximate. The bug classification is one agent's reading of the commits, about ±3 per bucket.

- **Unit and component tests:** 335 spec files (excluding `*.live.spec.ts` and `*.samples.spec.ts`), about 4,860 test cases.
  - About 97 files run against a real wa-sqlite database (MemoryVFS).
  - 13 mount whole pages from `src/views/`.
  - Sync is covered by multi-device scenario tests (`src/sync/__tests__/cornerCases/`, `convergence.spec.ts`).
  - About 42 files name a design section in a comment ("design §9"). Test names carry no such references, and no file maps rules to tests.
- **Browser tests:** none that work. The only Playwright spec is the create-vue scaffold `e2e/vue.spec.ts`; it would fail and is not in CI. No coverage tooling is installed.
- **Product records:** REQUIREMENTS.md holds about 45 prose one-liners, and no stories exist anywhere. The real spec is the decisions and design docs in `docs/plans/`, the sync scenarios in `docs/scenarios/`, the build records' calls, and TASKS.md's Done entries.
- **What slipped past the tests.** These are the last 60 `fix` commits, 2026-11-29 to 2026-12-09:
  - about 28 were page UI and wiring (a message that never reached the page, a hint not dropped, a wrong status label);
  - about 17 were in the import store, about 9 of them a risk to data (a kept edit applied to the wrong lines after Combine, Split or Undo; a second tab overwriting a choice);
  - about 9 were styling and layout only (the PDF crop's width on a phone, fixed three times in one day);
  - 5 were tooling, 1 was engine logic, and none were database or sync.
- **How those bugs were found.** About 52 of the 60 fixes touched a test file. The fix commits added or changed the tests, so it is inferred, not checked one by one, that the bugs surfaced in review rounds and browser passes, not through an existing failing test.

Reading: the logic, the database and sync are well covered. What escapes is pages wired to their stores, layout at phone width, and interactions inside the import. Today those cost Pavel browser passes.

## 4. Approaches considered

- **A. One catalogue of stories as the backbone (chosen for phase 1).**
  - The catalogue gives stories per area, each with rules carrying stable IDs, concrete examples and their sources.
  - Tests name the rule IDs they check, and a script builds the matrix from the test names.
  - New journey tests drive pages over a real database, plus a small Playwright suite at phone and PC width.
  - A gate step notices changed expectations.
  - UX sweeps use the catalogue as their yardstick.
  - Uniformity is enforced by one shared component per pattern plus a static check.
  - It costs the most up front, and every later feature has to update its stories.
- **B. Conventions and safety nets, no catalogue.** Test-writing conventions, page-driving helpers, mutation testing, Playwright smoke tests with screenshots, and the UX review re-run for each feature. It is cheaper. But "expected" stays scattered across the docs, nothing lists what is untested, and noticing changes rests on screenshots, which agents tend to re-record without looking.
- **C. Formal BDD** (Gherkin feature files run as tests, e.g. `playwright-bdd`). Rejected: it adds step definitions to maintain for both the in-memory and the browser tests, it is slower, and it repeats the catalogue in a rigid syntax. A gives most of its benefit with plain markdown.

Pavel asked for the catalogue, A's backbone. The rest of A is in §5 as proposals.

## 5. Phases

1. **The story catalogue (decided; done 2026-12-09).**
   - Agents write `docs/stories/<area>.md` from the docs only, in the format of `docs/stories/README.md`.
   - They do not read `src/` or the tests, so the catalogue stays an independent yardstick: whoever writes a test from it has not read the code it tests.
   - One area (accounts and balance corrections) is written first as a pilot to calibrate the format; the other areas follow in parallel.
   - A validator checks the format, and a fresh agent samples rules against their cited sources.
2. **Compare the catalogue with the app (done 2026-12-10, see the status line).**
   - Agents compare each area's rules with the tests and the code, and record which rules are tested, at which level, and which are not.
   - Behaviour that is built but in no doc gets a story marked with source `app`.
   - Then the `[gap]` and `[conflict]` markers are triaged. Most gaps found from the docs alone will be answered by the app. Only the business-logic ones that stay open go on Pavel's calls page, following the global calls rules.
3. **Rule IDs in tests, and journey tests (built by the stories build, 2026-12-10; docs/plans/2026-12-10-stories-build-design.md §3.1 to §3.5).**
   - Built: `npm run stories:coverage`, the journey helper `src/test-utils/journey.ts` with `src/journeys/`, and the rule in CLAUDE.md that a test names its ID. The existing tests of ACCT and TZ were tagged throughout (G1, G2; `npm run stories:coverage` at 5129d0b, after the stories build, shows ACCT 84 of 90 live rules named and TZ 75 of 80; D1 had written TZ as 73 of 80); the other areas carry only the IDs of the build's own fix tests (at 5129d0b: SYNC 9 of 80, STAGE 6 of 138, TXLIST 4 of 113, TXN 3 of 125, GAUGE 3 of 141, MATCH 2 of 99, PILE 2 of 66, APP 3 of 38, STMT 1 of 83, RATES 1 of 43; TAGS, PERIOD, BUDGET and CONF none) and get more as tasks touch them.
   - Tests that check a rule name its ID (`describe('ACCT-07 …')` or `it('ACCT-07.1 …')`), and a script builds the rule-to-test matrix from the names: uncovered rules, and tests naming a retired or unknown ID.
   - New journey tests mount a page over a real in-memory database and drive it step by step through shared helpers, checking what the user sees. The helper's drivers and waits (`goTo`, `click`, `fill`, `choose`, `see`, `notSee`, `rowsUnder`, `waitForField`, `waitFor`, `waitForText`) and the zone helpers (`otherZone`, `aheadZone`, `dayIn`, `atRunZone` in `src/test-utils/zones.ts`) are described in CLAUDE.md, Commands; seed before the first `goTo`, since a `goTo` to the same path with another query reuses the page. That is the level where most escaped bugs lived.
4. **Noticing behaviour changes (built by the stories build, 2026-12-10; design §3.4).**
   - Built as the gate's `behaviour` step (`scripts/check-behaviour-change.mjs`), with `merge-task.sh --trailer` repeatable. One merge before it existed, 7ba8b41 (the Transactions seam fix), changed a RATES-08.4-tagged test's expectation (`useDayRates`, a partial batch) with no `Behaviour-change:` line; only TXLIST-11.7 was recorded. The check's replay of the earlier merges found that one case, and it stands as a note.
   - A gate step compares the ID-tagged tests with `main`. When an expected value changes or a tagged test disappears, the merge commit must carry a trailer naming the IDs and the reason, in the shape `Behaviour-change: <rule IDs> <what changed> (<the decision or call behind it>)`. Without it the merge fails.
   - `scripts/merge-task.sh` already takes `--trailer`.
5. **Real-browser tests (started by the stories build, 2026-12-10; design §3.6).** `npm run test:e2e` runs the first journeys (a first visit, correcting a balance, an unknown address, a second tab syncing) at both widths with screenshot baselines; it is not in the gate yet. The `Look-change:` trailer, which approves a changed baseline, waits until the baselines have been stable for a week.
6. **UX sweeps against the catalogue (proposed).**
   - The `ux-consistency-review` skill reads `docs/stories/<area>.md` as its yardstick instead of writing a fresh spec each run.
   - A finding Pavel confirms becomes a new rule with a test.
   - The skill is changed only after phase 2, once the catalogue has been checked against the app.
7. **Uniformity enforced (proposed).**
   - The skill's pattern inventory (`.claude/skills/ux-consistency-review/references/patterns.md`) becomes a table of one shared component per pattern: a transaction is drawn by `TransactionRow`, money by `formatMoney` and `formatApprox`.
   - A static check in the gate, like the Tailwind classes check, fails when a page draws one of them another way.

## 6. Principles

- **Test each rule at the lowest level that can see it.** Calculations get plain unit tests. "After Y, the page shows X" gets a mounted page over a real database. Only a handful of whole journeys run in a real browser.
- **Depth follows risk.** Go deep on totals, balances, sync, duplicate imports and kept edits; stay thin on cosmetics.
- **The yardstick comes from the decisions, not from the code.** A test that repeats the code's own understanding cannot catch a misreading.
- **A test must catch the bug** (CLAUDE.md, Working rules). Mutation testing (Stryker) could later measure this across a module.

## 7. Log

- **2026-12-09:**
  - Surveys of the tests, the product records and the escaped bugs; their results are in §3.
  - Goals agreed, and the catalogue requested.
  - Branch `test-stories` created; the catalogue's format is in `docs/stories/README.md`.
  - Pavel asked for a time-zones area (`TZ`) and allowed longer, more readable prefixes. He then worried that FILE (future receipt photos), REVIEW (future analytics) and IMPORT (a database import) would be too generic, so each area is now named after one specific concept of the app:
    - transactions: TXLIST, TXN;
    - accounts and tags: ACCT, TAGS;
    - budgets: PERIOD, BUDGET, GAUGE, PILE;
    - import: STMT, MATCH, STAGE;
    - the rest: SYNC, CONF, RATES, APP, TZ.
    The naming rules are in `docs/stories/README.md`, "Naming an area".
  - All 16 areas mined from the docs, 13 agents in parallel. Fresh agents then checked about 450 rules against their cited records and fixed what they found: wrong citations, misreadings, rules a newer record replaced, wrong examples and wrong markers. The changes include eight `[known defect]` rules and several gaps that turned out to be answered.
  - A consolidation pass then removed the rules two areas stated twice, kept each where the areas table puts it, and added cross-references; time-zone rules stay in TZ.
  - Calls for Pavel: [../artifacts/2026-12-09-catalogue-calls/index.html](../artifacts/2026-12-09-catalogue-calls/index.html) (published copy: https://claude.ai/artifact/J4odXa3eVMxmFX4M63kE1U; answers in its database, collection `answers`, saved as `db/answers.json` beside it). It has 8 calls:
    - four on time zones (TZ-12.2, TZ-01.5, TZ-04.6/04.7, TZ-11.9);
    - four departures from his earlier answers (BUDGET-05.9, MATCH-15.2, TAGS-11.9, MATCH-10.8).
    
    Unanswered calls stay as the app does it now. What the app does for each was read from the code on 2026-12-09.
  - Pavel, going away for the evening: "please continue until 7d period is 60% used." Next: phase 2 (§5), comparing the catalogue with the tests and the code, starting with a pilot area.
- **2026-12-10, night:**
  - Phase 2 done for all 16 areas (`docs/stories/coverage/`). Of 1,408 rules:
    - 962 are tested, 267 partly, 72 untested. That is after an independent recheck of 191 sampled "tested" rows, of which 17 were downgraded to partly. Read "tested" as an upper bound: at the same rate, the unsampled rows suggest nearer 890, about 63 %;
    - for 13 the code does something else;
    - 87 gaps or conflicts are answered by the code;
    - 6 known defects are confirmed and 1 is fixed.
  - Gaps and conflicts triaged. The minor ones became rules sourced to the app; the open ones keep their markers, with what the app does today in Source.
  - Fixes found are in TASKS.md "Testing".
  - The unit suite was run under five machine zones: no app bug, 5 tests that assume Berlin.
  - Night report for Pavel, with five more calls and two go/no-go questions (start the fixes; how tests get written from now on): [../artifacts/2026-12-09-testing-night-report/index.html](../artifacts/2026-12-09-testing-night-report/index.html) (published copy: https://claude.ai/artifact/JvWu6Bch1ue6seTWcAAMyh; answers in its database, collection `answers`, saved as `db/answers.json` beside it). Until he answers, nothing in the app is changed.
