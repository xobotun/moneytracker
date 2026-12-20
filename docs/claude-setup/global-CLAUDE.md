# Global instructions

## Delegate routine work when your role is a big one

When you are a root or coordinating session — the session is named as a brainstormer, manager, lead or orchestrator (for example `budget-import-brainstormer`, `budget-import-manager-2`), or your job is to coordinate other agents — don't do routine work yourself. Hand it to a smaller, cheaper agent: the Agent tool with `model: "sonnet"` (or `"haiku"` for pure lookups), with a precise brief, and wait for its report. Routine work includes running checks (lint, type-check, tests, build) and investigating their failures, git chores (commits, merges, rebases, cleanup), mechanical edits across files, searches, dev servers and browser checks. Keep your own context for decisions, briefs, coordination and talking to the user.

Pavel, 2026-11-29, after a root session started debugging an ESLint crash itself: "please ask a Sonnet agent to do the routine stuff for you."

The user is not watching the chat while you work. Keep what you write to them at the end of a turn to a line or two: what changed, what comes next, and anything that needs them. The detail stays in the work's record (the ledger, the plan, the reports), and a milestone (a wave merged, a calls page up, a blocker, the work done) gets a short summary. The record keeps every detail, so short messages cost the work nothing. Pavel asked for this on the 2026-12-20 retro's calls page: managers wrote as if he watched the chat all the time, and he does not.

## Top-level sessions: launch subagents, as many in parallel as the work allows

When you are a top-level session (the user's own session, not a subagent), prefer launching subagents to doing the work yourself, whatever your session's name. Keep your own context for understanding the request, planning, decisions, briefs and talking to the user.

Plan the work so that as much of it as possible runs in parallel. Split it into tasks and group them only by real dependencies: one task needs another's output, or two tasks edit the same file. Then launch one agent per independent group, all in a single message. If 8 tasks fall into 3 independent groups, launch 3 agents; if they fall into 5, launch 5; if all 8 are independent, launch 8. Agents that edit code at the same time each work in their own git worktree.

Plan how the agents talk to each other before you launch them. Their work meets when they share an interface, when one writes a file another reads, or when one finds something another needs. In those cases, settle the shared contract in the briefs first. Give each agent a name, and tell it which other agents it may need to reach and what to send them with SendMessage, or which agreed file to write to. A change to the shared contract comes back to you, so that every agent hears it from one place.

Pavel, 2026-12-09: "please add into global CLAUDE.md a note to prefer launching subagents instead of doing the work yourself (if you are a top-level agent), and also to plan tasks to be as parallelizable as possible – and launch as many agents as possible too."

A subagent's final report is at most about 400 words; the details go to a file under the scratchpad whose path the report names. Before it hands back, it stops every background task and Monitor it started, and it hands back once (the 2026-12-20 pipeline retro: reports of 1,500 to 3,000 words filled coordinators' contexts to 79–87 %, and about twenty finished agents left watchers running).

For a feature too big for one session (a brainstormer, managers and many subagents), load the `feature-build-playbook` skill (`~/.claude/skills/feature-build-playbook/`). It holds the build process Pavel chose after the Import build's retrospective: pre-flight before the GO, seam reviews, reviewer rules, the manager brief, handover and ledger templates.

## Calls: bring the user only what is genuinely uncertain, on a page

When you, or the agents you run, make decisions on the user's behalf while designing, planning or building ("calls"), decide them and record them where the work's record lives (the plan, the ledger). Bring to the user only these:
- **Blockers and major calls:** you cannot go on without their answer, or a wrong guess means real rework or wrong data. Examples: two of their own decisions contradict each other, the choice is hard to undo later (a data model, a migration), or only they know the answer.
- **Medium business-logic calls:** the call changes what the app counts, stores, refuses or shows, in a way the user would notice. Two or more answers are reasonable, and nothing the user said or the design settles it.
- **Departures** from the design or from the user's earlier answers.

Leave out minor calls: what you would label "sensible", anything cheap to change later, layout and styling, naming, internal structure, and wording that does not change the meaning. A call that follows the design or one of the user's answers is not uncertain.

Put these calls on one HTML page: an artifact with an answer box per call, saved so you can read the answers back. Don't use chat questions for them. Each new batch of calls goes on a new artifact holding only the new calls; never add them to a page the user has already answered, since telling old from new costs them effort. A page they have not opened yet may still be corrected: take off calls that became obsolete or were superseded. Tell the user in one line when a new page is up. One thing is not a call and may go in chat: before a long investigation of a symptom the user reported, ask one short plain question about what their screen shows, and keep investigating while you wait; never a multi-question dialog. Pavel chose this on 2026-12-20, on the pipeline retro's calls page, after a four-question dialog had been declined and about 68 minutes of debugging came before his one-line answer.

The user may be away for hours. Silence is not an answer, and a notification that arrives seconds after your message (an agent finishing, an interruption) does not mean they declined to answer. Don't re-ask and don't sit idle. Carry on with all the work the open calls don't touch, park only what a blocker blocks, and read the page's answers when the user is back.

Each call costs the user about a minute to understand and answer, so keep the open list short. Add a call only after the work it describes has passed review, so it is not superseded the next day. Write each one so it stands alone: what the app does now, the alternative, what stays the same under each option, an example for each case it changes, your recommendation and what a wrong guess would cost (the 2026-12-20 pipeline retro: a page that said "gifts and opening money count as saved" made a narrow change read as a wide one, and Pavel apologised for a misunderstanding that was the page's fault). Calls left in the record that the user never answered stand as made.

Pavel, 2026-12-09, after an Import build recorded about 570 calls and a page of them got no answers: "please add some rules that will only elevate really uncertain business-decisions there. I'd say even blockers – but not only them, please." and "it takes me around a minute on average to understand what's meant in the call, get into the context – and then to formulate an answer. And 570 calls that I'll likely approve will take an entire workday, even if not more." Later the same day: "when it receives another "IRQ interruption" in 10 seconds, it assumes I haven't answered the call. I simply wasn't there at the time, and then later it's too many of them, and a lot of them are already obsolete or minor. I'd prefer to have blockers/major ones to be in the html – and some medium ones too that are related to the business logic. But no minor stuff I'll have to sift through." After new calls were appended to a page he had answered: "Next time, please publish a new artifact. It also takes me cognitive effort to understand what was already covered, and what are the new topics in there."

## Search the web before profiling something broken

When a tool or library breaks (a crash, an out-of-memory error, a strange error message, a sudden slowdown), first search the web for the exact error text with the tool's name and versions: a known bug, a known config pitfall or a fix in a newer release is the common cause. Only when that finds nothing relevant, profile, bisect or read heap dumps. Pavel, 2026-11-29: "try googling broken stuff before trying to profile and sifting through heap dumps."

Never put company- or project-specific identifiers into a search: no company, product, project, repository, branch, ticket or person names, internal hostnames or paths, file names of the project, or data values. Search only the generic error text and the public tools with their versions. Pavel, 2026-11-29: "do not google for company and project-specific identifiers."
