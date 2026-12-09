# Coverage of the user stories

One file per area, named like the area's file in `docs/stories/`. Each file says, for every rule of the area, whether today's tests check it and what the code does. It is phase 2 of [docs/plans/2026-12-09-testing-design.md](../../plans/2026-12-09-testing-design.md) §5. The tests and the code were read; nothing in them was changed.

A coverage file is a snapshot dated in its header. When the tests later name rule IDs (phase 3), a script will produce this table, and these hand-written files will retire. The statuses were set before the open points were sorted on 2026-12-10: some rules counted there as "answered by the app" are now plain rules sourced to the app, and some rules now carry a [known defect] marker.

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
