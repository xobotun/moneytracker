# Ledger, events, answers and status formats

Part of feature-build-playbook. All of these files live in the build's workspace, a folder of its own (moneytracker: `.superpowers/sdd/<date>-<feature>/`, git-ignored). SDD's scripts and the project's wrappers keep each plan's briefs and review packages in that plan's own folder beside it, so point `task-brief.sh` at the build's ledger with `-l`.

| File | Holds | Who writes it |
|---|---|---|
| `progress.md` | Rulings, ROUTE lines, review verdicts, merges, per-wave token use | The manager; the brainstormer before the GO |
| `events.md` | Everything else: dispatches, agent ids, waits, progress notes | The manager |
| `answers.md` | Pavel's answers, one line per call | Whoever receives the answer |
| `manager-brief.md`, `handover-<n>.md` | See their templates | The brainstormer, the managers |

*Why the split:* the single Import ledger took 41 appends in 3 hours and reached 190 KB, while the same facts also lived in git, the reports and the handover. A new manager needs `progress.md`, not the event stream.

## progress.md

The first line is the identity SDD's resuming checks: `# SDD ledger — plans: <plan 1 path> and <plan 2 path>` (one plan: `# SDD ledger — plan: <path>`). Then a header naming the plans, the design, the base branch with its hash, and the worktree naming pattern. Then one section per wave: `## Wave <n> (BASE <hash>)`. When two plans run, number the combined schedule once in the header and use those numbers, or prefix the plan (`## Wave E3`, `## Wave P2`).

A section holds SDD's own lines, unchanged, because SDD's resuming reads them (`Task <N>: complete (commits …)` marks a task done, and a last `fix round` line marks it mid-loop):

```
Task <N>: complete (commits <base7>..<head7>, review clean | <K> parked)
Task <N>: fix round <R>/5 (<X> addressed, <Y> open — <one-liners>; commits <a7>..<b7>)
Task <N>: minor (deferred): <one-liner> [module <module>]
Task <N>: parked — <finding> — Ruling: <why the code stands>
Ruling: <what was decided> — <why> — <what it costs if wrong>
```

and these lines that this skill adds:

```
ROUTE <task>: <what that task's brief must know> (from <source: review of T13, scan M12, Pavel's answer slug>) [open]
Verdict <task> r<round>: <Approved | Needs fixes> (C<n> I<n> M<n>), probe: <one line> — <report path>
Merge <task>: <hash> on <branch>; gate lint <code>, type-check <code>, tests <code> (<count>), build <code>
Seam <module> after wave <n>: <verdict> (C<n> I<n> M<n>), minors re-read <k> — <report path>
Docs pass w<n>: <hash>; routes written: <tasks>
Usage wave <n>: <task> <model> <input>M in/<output>M out; …; ctx <n> %, 5h <n> %, 7d <n> %
```

Write a task as `T17` (or `Task 17`) when its id is a number, and as `P4` or `R2` when it has a letter: moneytracker's `scripts/sdd/task-brief.sh` appends every ledger line that contains `ROUTE` and the task written that way.

- **ROUTE lines** carry `[open]` until the docs pass writes them into the task's plan section, and then `[in plan <hash>]`. Before a handover, `grep -c '\[open\]' progress.md` must print 0. One Import handover left its newest routes only in the ledger, and the next manager extracted two briefs again.
- **Deferred minors** (`minor (deferred)`) carry the module they sit in, so that the seam review of that module reads them again. The root of the Import build's worst bug was a deferred minor.
- **Usage lines** take each task's tokens from `~/.claude/scripts/ctx-usage.sh --tasks <session id>` where it exists, leaving out readings it marks stale or unreliable. Otherwise use the token total in the agent's completion notice, when it shows one. They tell the next manager what a comparable task costs, which decides whether an Opus wave fits the 5-hour window.
- **A gate line** gives each check's real exit code. "Passed" without a code, or a code read through a pipe, is not a gate result.

Reviews and reports go to files; a cheap agent may append these lines from them, so the manager's context holds the verdicts, not the reports. *Why:* in the MoneyLover build (2026-12-19), one manager reached about 85 % context mostly from per-event appends and relayed reports.

## events.md

Write one line per event, newest last: `<HH:MM> <task or agent>: <event>`. Agent ids for resuming go here (`T18 implementer = <id>`, `T18 reviewer = <id>`). No rule depends on this file, so it may be terse.

## answers.md and call slugs

Every session reads Pavel's answers from this one file. Whoever receives an answer, in any session, adds it here.

```
call-<slug>: <Pavel's words, verbatim> (<date>, <where: page | chat | manager session>)
```

- A call is named by a short slug, such as `call-refund-by-reference`, never by a number. Plans, the calls page (its answer ids) and this file use the same slug. In the Import build, the brainstormer's call numbers did not match the plan's, which cost a relabel commit, and a docs agent missed a confirmation.
- A session that learns that Pavel answered in another session asks that session for his exact words; a paraphrase is not an answer.
- Which calls reach Pavel at all, and how the page works, is in the global CLAUDE.md section "Calls: bring the user only what is genuinely uncertain, on a page".

## Status messages between sessions

Each status message is one line. Anything longer goes into `progress.md`, which the other session reads when it needs to.

```
<session>: <task or wave> <verdict or state>; next <step>; [held <what> (<why>);] ctx <n> % · 5h <n> % · 7d <n> %
```

Example: `manager-2: T18 r2 Approved, merged 4c1e2a9; next wave 6 (T19, R1); ctx 41 % · 5h 38 % · 7d 52 %`

*Why:* manager-1 and the brainstormer exchanged 54 multi-paragraph status messages for about 30 agent runs. Status per event grew manager-2's context by about 22 points in 2.5 hours. Pavel had to ask three times for the usage numbers.

## Messages to Pavel

Pavel is not watching the chat while a build runs. A turn's closing message to him is a line or two: what changed, what's next, and anything that needs him (a calls page, a blocker, a held wave). A milestone (a wave merged, the build done) gets a short summary with the usage readings. Everything else stays in `progress.md` and the reports, where he reads it when he wants.

*Why:* on 2026-12-20 Pavel said managers wrote as if he watched the chat all the time; he does not, and he asked for shorter per-turn reports.
