# Coverage of the user stories

One file per area, named like the area's file in `docs/stories/`. Each file says, for every rule of the area, whether today's tests check it and what the code does. It is phase 2 of [docs/plans/2026-12-09-testing-design.md](../../plans/2026-12-09-testing-design.md) §5. The tests and the code were read; nothing in them was changed.

A coverage file is a snapshot dated in its header. The live rule-to-test matrix is now `npm run stories:coverage` (`scripts/story-coverage.mjs`), which reads the rule IDs that tests name at the start of their titles. It counts only tests that name an ID: ACCT and TZ were tagged throughout (2026-12-10: ACCT 84 of 90 live rules named, TZ 75 of 80 at 5129d0b; D1 had written 73), and the other areas carry only the IDs of the stories build's own fix tests (at 5129d0b: SYNC 9 of 80, STAGE 6 of 138, TXLIST 4 of 113, TXN 3 of 125, GAUGE 3 of 141, MATCH 2 of 99, PILE 2 of 66, APP 3 of 38, STMT 1 of 83, RATES 1 of 43; TAGS, PERIOD, BUDGET and CONF none), so a rule of another area whose tests are not tagged yet shows there as named by none, while the snapshot still says what the tests check.

At the end of part 2 of the stories build (main 75b92ae; the run saved as `.superpowers/sdd/2026-12-10-stories-build/coverage-p2-final.json` read 5,874 tests in 379 spec files, 16 areas, no dynamic titles, no parse errors, and the same counts but TZ's 85 live rules, since the final fixes added TZ-16.6's wording; a run at 75b92ae reads 5,881 tests): ACCT 85 of 90 live rules named, TZ 82 of 86, SYNC 12 of 80, MATCH 8 of 99, STAGE 7 of 138, TXN 6 of 128, TXLIST 4 of 113, TAGS 4 of 108, GAUGE 3 of 141, PILE 3 of 67, APP 3 of 38, PERIOD 2 of 84, BUDGET 1 of 93, STMT 1 of 83, RATES 1 of 43, CONF 0 of 27; 222 of 1,418 live rules in all. No test names an unknown or `[retired]` ID. The areas with few named rules are those whose tests are not tagged yet, as before.

The dated area files stay as they are, as snapshots, and fix tasks do not edit them, because they carry what titles cannot: the code citations, the `partly` notes, the findings, the tested behaviour with no rule, and the status of the areas whose tests are not tagged yet. When a test is tagged, or a rule is fixed, the live matrix and the story file change; the snapshot keeps saying what it said on its date. The statuses were set before the open points were sorted on 2026-12-10: some rules counted there as "answered by the app" are now plain rules sourced to the app, and some rules now carry a [known defect] marker.

## A file

```markdown
# ACCT coverage

Checked: 2026-12-10 against `src/` and its tests at commit <hash>; story file as of the same day.
Summary: <n> rules: tested <n>, partly <n>, untested <n>, differs <n>, not built <n>, answered by the app <n>, defects confirmed <n> / fixed <n>.

| Rule | Status | Level | Tests | Code | Note |
|---|---|---|---|---|---|
| ACCT-01.1 | tested | page | `src/views/__tests__/AccountsView.spec.ts` › "…" | `src/views/AccountsView.vue:120` | |
```

After the table come two sections:
- `## Findings`: every `differs`, `not built` and `defect fixed` row, plus anything else worth fixing found on the way. Each gets one line with the rule ID, what the code does against the rule, `file:line`, and its weight:
  - **data:** wrong stored data;
  - **numbers:** wrong amounts or totals shown;
  - **flow:** a step the user cannot do, or one that does the wrong thing;
  - **cosmetic**.
- `## Tested behaviour with no rule`: tests that assert a user-visible outcome no rule states. Each gets one line, `path › "test name"`, and the outcome. These are candidate rules sourced from the app; they are not added to the story file from here.

## Statuses

- `tested`: at least one test asserts the rule's outcome, the key point of the rule and of its example, rather than merely running the code. Name the most direct one or two tests.
- `partly`: tests touch the rule but miss its key outcome or some of its cases. Say what is missing.
- `untested`: the code does it (cite `file:line`), and no test asserts it.
- `differs`: the code does something other than the rule. This is a finding.
- `not built`: no code does it. This is a finding.
- `app: <what the code does>`: the status of a rule marked `[gap]` or `[conflict]`, with `file:line` and whether a test pins that behaviour.
- `defect confirmed` / `defect fixed`: the status of a rule marked `[known defect]`; "fixed" means the code now does what was decided.

A rule that states an absence ("there is no X") is `tested` when a test asserts the absence and `untested` otherwise. It is never `not built`.

**Level** names the test cited, at the most direct level that checks the rule:
- `calc`: a pure function;
- `repo`: a repository over a real database;
- `store`: a Pinia store over a real database;
- `component`: a component mounted;
- `page`: a view from `src/views/` mounted;
- `—`: no test.

The summary counts the rules present in the area file. The numbering has gaps from the consolidation of 2026-12-09.
