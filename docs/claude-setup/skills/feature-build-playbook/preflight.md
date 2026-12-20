# Pre-flight before the GO

Part of feature-build-playbook. The brainstormer runs it once the plans are written and before the first manager gets its GO. It replaces SDD's pre-flight scan, which a manager would run before Task 1. In the Import build, that scan ran beside Task 1 and found 50 problems, 5 of them blocking, so Task 1 needed an extra round.

## 1. List the overlaps inside each wave (a script)

```bash
node ~/.claude/skills/feature-build-playbook/scripts/wave-overlaps.mjs <plan.md> [<plan.md> ...] \
  [--wave "<name>: <task ids>"]... > <workspace>/overlaps.txt
```

- The script reads the `### Task <id>:` sections. It takes every plan's `## Wave <n>` headings (named `<plan file> <n>` when there are several plans) and adds one wave per `--wave`, for a plan that lists its waves in prose or a wave that mixes two plans.
- For each wave, it prints every file path and code name that two or more tasks name. A `*` marks the task that writes the file (its **Files:** block) or declares the name (its code block).
- A name declared by one task and used by a sibling in the same wave is a real conflict, because the sibling's worktree will not have it. Run on the Import engine plan as it stood before its pre-flight, the script lists `loadPdfjs` and `TextRun` (made by Task 5, used by Task 8, both in wave 2) and `textMatch` (Tasks 11 and 15, wave 3).
- The script only lists. It cannot see a dependency written in plain words ("an undone import leaves nothing"), and it shows capitalised prose words as noise. The scan agent judges each row.

## 2. Scan the plans (one Opus agent)

Give the agent the plans, the design, the project's CLAUDE.md, the code at the current head, `overlaps.txt`, and the design's answers to `design-checklist.md`. It writes `<workspace>/preflight-scan.md`, read-only on the repository. It checks:

- **Each overlap row:** whether it is a real conflict or harmless.
- **The plans against the code:** names, signatures and files the plan assumes. A plan once had a task use a row mapper that was private in the code.
- **The plans against CLAUDE.md:** the house rules, such as migrations, the gate, and who may edit shared files.
- **The plans against the design, and the design against itself.** Contradictions inside the design (a count against a recency rule, a balance rule against a bridge rule) reached the build unnoticed.
- **Process traps:**
  - tasks told to edit the plan file, or one shared file, in parallel;
  - UI checks on screens that cannot be reached yet;
  - a gate check that fails every task until a later task lands;
  - a task that needs a later wave's output.
- **The design checklist answers:** a task that contradicts one.

Use SDD's table shape: one row per pair of tasks that share a file or an interface, and one row per task for its own consistency. Label every finding **blocking**, **important** or **minor**, and give each one a proposed ruling.

## 3. Triage

- **Blocking and important findings:** one plan-edit agent applies them before the GO, and the brainstormer records each one as a `Ruling:` line in `progress.md`.
- **Minor findings:** each becomes a `ROUTE <task>: … [open]` line in `progress.md`, for the task it concerns. The per-wave docs pass writes it into that task's plan section. Do not edit the plan for minor findings up front. In the Import build, one Opus agent applied all 50 findings, the 29 minor ones included, in a 23-minute pass on the critical path, although only the 21 blocking and important ones were needed before the build.
- **Renumbered tasks:** after any renumbering, grep the workspace's rules files and briefs for the old numbers. *Why:* a stale "Task 16" stayed in a workspace's rules after renumbering (MoneyLover build, 2026-12-19).
- **Record the result** under `## Pre-flight` in `progress.md`: the scan's path, its counts per label, and the hash at which the plan edit merged.

## 4. Then the GO

The GO goes out only after the plan edit has merged. It names that hash (see `manager-brief.md` for the format).
