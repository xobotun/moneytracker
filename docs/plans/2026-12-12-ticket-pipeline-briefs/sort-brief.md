# Sorting the Backlog: the shared brief

*Updated on 2026-12-20 from `docs/plans/2026-12-20-pipeline-retro.md`.*

The YouTrack project MTKR is Pavel's backlog for his moneytracker app; the repository is `/Users/pavel.maminov/work/playground/moneytracker`. Pavel has just reworked the columns. Every open task now sits in State **Backlog**, and your job is to sort the Backlog tasks of your epics into the right column.

## The columns, as Pavel defined them (2026-12-12)

- **Ready For Claude:** "it is ready for implementation". A Claude session could pick it up and build it without asking Pavel anything.
- **Ready For Human:** "something I must do, or make a decision". Pavel has to act or decide before anything else can happen.
- **Backlog:** not sorted yet, or not ready for either column. Leave a task here when none of the above fits.

The other states are In Progress and Done; leave them alone.

## How to decide

Read each task's whole description, not just its summary. When you're unsure, check the code with a quick grep in `src/`, or the design doc the task links to.

**Ready For Claude** when all of these hold:
- **Scope:** what to build or fix is clear from the description and the docs it links to: a defect with a known cause or a stated expected behaviour, a decided feature with a design, a measured performance problem with a named fix, a test or tooling job, a visual fix with a stated target.
- **Decisions:** every business-logic decision is made. A "(call)" marked as Claude's call that "stands unless Pavel objects" counts as made. An open question, a "Decide: …", or "to be discussed with Pavel" means it is not ready.
- **Pavel's hands:** none needed. Testing on his real Android phone, his credentials, a live Supabase, S3 or GitHub data repository, his real bank statements, or a purchase or sign-up are all things only he can do.
- **Not parked:** Pavel did not park or postpone it. Words like "later", "not soon", "parked", "postponed until …", "with analytics" or "nice-to-have" mean it is parked.
- **Not blocked:** it does not wait for another open task. The task that blocks it may be in any column.

**Ready For Human** when the next step is Pavel's: a decision ("Decide: …", an open call, a question to him in the text, "Pavel is not sold on …"), or an action only he can take (a phone test, credentials, a live service, a dedicated data repository, a manual check in his browser).

**Stay in Backlog** in these cases:
- it is parked or postponed;
- it is a big feature that needs a design or a brainstorm first, and Pavel hasn't asked for it yet (reports, notifications, open banking, OCR and the like);
- it waits for another open task.

## What to do per task

Fetch each task right before changing it, and check that its State is still **Backlog**. Pavel is sorting tickets himself at the same time: skip any task whose State has changed, and list it in your report.

- **Ready For Claude:** set the State, nothing else.
- **Ready For Human:** set the State, then add one comment that tells Pavel exactly what is needed from him. Start it with **"Needed from you:"** and add one or two sentences: the decision with its options and a recommendation, or the action. A reader must understand it without opening anything else.
- **Stay in Backlog:** change nothing.

Rules for every change:
- Use the YouTrack MCP tools, loaded with ToolSearch: `select:mcp__youtrack__get_issue,mcp__youtrack__update_issue,mcp__youtrack__add_issue_comment,mcp__youtrack__search_issues`.
- `update_issue` gets only `customFields: {"State": "…"}`. Never pass a summary or description, and never touch the epics, Done issues, Type, Priority or tags.
- Never look for, read or print the YouTrack token.
- Set no tag: YouTrack itself labels what its MCP writes as AI-assisted (Pavel, 2026-12-20); begin each comment you write with `🤖 ai-assisted`. Quote no ticket ID that does not exist yet, and name the epic of any ticket you create.
- A task with an open "Needed from you" section goes to Ready For Human.
- Your issue list comes from `MIG/issues-v6.json`, a dump taken minutes ago that holds every issue with its parent epic, State and description. `MIG` is the folder this brief is in.

## Files each ticket touches

For every Ready For Claude task, put the files its build will touch in the ledger's reason column. Grep every file you name in `src/`; never guess one. Also run `git diff --name-only main...<branch>` for each open branch of the area. Tickets that share a file go in different waves, and a shared type file has one owner per wave: other tasks add an optional field only through a ROUTE line the manager approves. When a plan's tasks were renumbered, grep the workspace's rules files and briefs for the old numbers.

## Ledger

Write `MIG/sort/<your name>.tsv` with one line per Backlog task of your epics:

`<ID>\t<new State, or Backlog>\t<one-line reason>`

For a task you skipped because Pavel had moved it, the State column says `skipped`.

## Report

Keep it under 200 words, stop every background task you started, and hand back exactly once:
- counts: Ready For Claude, Ready For Human, left in Backlog, skipped;
- the 5 Ready For Claude tasks you think are the best next picks, with a few words each;
- any task where you wavered between two columns;
- pairs of tasks that share a file.
