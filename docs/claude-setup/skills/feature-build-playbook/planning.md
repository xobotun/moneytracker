# Planning rules

Part of feature-build-playbook. These are additions to superpowers:writing-plans for a multi-wave build. Each one names the Import build incident behind it.

## Decision tables for rule-heavy tasks

A task whose rules interact gets those rules as a table in its plan section. Examples are pairing, pending and completed lines, fees, and planning a commit. Each row is one combination of inputs with its expected outcome, and each row becomes one test. The reviewer checks that every row has a test.

| Line kind | A row of mine within the window? | Another line wants that row? | Outcome |
|---|---|---|---|
| card payment | one | no | adds to that row |
| card payment | one | yes | waits, "row taken" |
| card payment | none | no | new transaction |
| pending | one completed line later | no | replaced by the completed line |

*Why:* tasks 11, 17, 14, 18 and 19 took 4, 5, 3, 3 and 3 fix rounds, 18 of the build's 55. Most rounds fixed holes that the previous round's own fix had opened.

## The store contract, walked before the first page task

The brainstormer runs it before the GO when the page plan is written; otherwise the manager runs it before the first page task. One agent walks the page plan screen by screen. For each screen, it writes down what the store must give:
- the reads;
- the actions;
- what each action returns (for example a stamp for Undo);
- the typed errors each action throws;
- the state that must survive a commit, an Undo, a reload or a second tab.

The store task is briefed from that list, with the list pinned in its brief as its contract. Page tasks cite it. If the store tasks have already merged when the walk runs, each gap becomes a small store task that merges before the page tasks that need it; a page task never patches the store on the side.

*Why:* store gaps arrived one at a time from three page tasks. One store task was reopened mid-build, a second store task was needed, and four page tasks waited about 1.5 hours.

The same goes for money-writing, import-write and sync tasks: the matrix of cases that apply joins the decision table, and the builder covers each in its own tests before review. The cases: edits kept from before the change, splits, two currencies, a typed pick against the bank's amount, CSV plus PDF of one statement, own transfers with a fee, deleted or merged categories, a second import of the same file, and Undo.

*Why:* in the December 2026 pipeline runs, five import tickets needed 2 to 3 review rounds each, re-entering these cases one at a time.

## A removable, dev-only UI harness in the first page task

- The first page task ships a page that exists only in development builds, for example a route registered behind `import.meta.env.DEV`. It mounts each of the feature's components over made-up data, so every later page task can drive its own screen in the browser.
- It is removable: the plan's last task deletes it, and the build check confirms that nothing of it reaches the production bundle.
- Each page task keeps its own browser check. The final browser pass covers only the flows that cross screens. Split that pass into a walk (fixes, with tests) and a script (checks and measurements).
- One browser per agent: builders never drive a shared browser tool. Each runs its own headless script on its own port, or browser checks run one at a time. Screenshots go under the session's scratchpad, never into a worktree, since the merge removes it. Only the coordinator restarts the review server. *Why:* in the MoneyLover build, four page agents resized and navigated each other's pages, and one task's screenshots vanished with its worktree.
- A browser agent sends its screenshot paths before it runs the gate, so the manager can look at them.

*Why:* eight page tasks reported their browser check as "not run" because their screen could not be reached yet, while the checks that did run found real bugs. The final browser pass, done by one agent, took four rounds of fixes, and the manager looked at screenshots itself only twice.

## A property test once the core module merges

- When the module that holds the feature's money rules merges (Import: the store), one task adds a seeded random test. The plan gives it its own task right after that module's task; if the plan lacks it, the manager adds the task. It runs random sequences of user actions, including a second tab's writes. Import's actions were keep, combine, split, ignore and remove file.
- After each sequence, it asserts the invariants. Examples: imported amounts equal the lines' totals, and no row is written twice.
- Every later task that touches the module runs the property test among its affected tests.
- Use the project's seeded random helper if it has one (moneytracker: `src/test-utils/seededRandom.ts`, whose `distinctCases()` counts them), and report distinct cases, not runs.

*Why:* the final review's one-tab bugs were of the kind a random sequence finds in minutes. Separately, a home-made generator repeated itself after about 10,000 numbers, so "20,000 random runs" were a few hundred distinct cases.

## Acceptance on real data, and the last tasks of a plan

- For a feature that merges the user's data, when that data is at hand (samples, or a data session holding an export), the plan's last tasks include a counts-only acceptance run of the finished engine and a check of the page's words and labels over one line of each outcome kind, local only. *Why:* in the MoneyLover build (2026-12-19), the acceptance runs found two problems that no synthetic or property test had found (67 contested lines against 21 expected, and contests against groupings the page never showed); the page's wording problems surfaced only in Pavel's own browser pass.
- Every plan ends with a final whole-build review (Opus) and a browser pass over the newest UI, after all fix rounds. Seam reviews are never folded into a task's review or skipped. *Why:* in that build, the wave-3 seam review was folded away and none ran for waves 5 to 7; the final review then found a wrong write and a critical bug.

## A model for each task

The plan marks each task's model. Always pass the model explicitly when dispatching.

| Role | Model |
|---|---|
| Plan writing, plan edits, the pre-flight scan | Opus |
| Implementer | Sonnet. Opus when the task has a decision table or many interacting rules |
| Test-writer | Sonnet |
| Task reviewer | Sonnet, with at least one probe (it found important issues on UI and store tickets). Opus for import writes, fees, rules, sync and money, and when the task sits on a seam between big chunks: a big chunk is a plan or a module that several tasks built (the engine, the store, the pages), and the task at the seam is the first one that uses another chunk's merged output |
| Seam review after a wave | Opus |
| Property test task | Sonnet, with the actions and the invariants listed in its brief |
| Fixer | The original implementer, resumed; escalate as SDD's fix loop says |
| Merge, gate, docs pass, browser checks, store-contract walk | Sonnet; Haiku for pure lookups |
| Lookups and mechanical runs | A trial of a local model (see below) |

**Local model trial:** Pavel is experimenting with a local Qwen. Ask him how a session reaches it before the first try. Try it on a lookup or a mechanical run, such as running the gate and reporting each exit code. Compare its result once with a Sonnet run of the same job, and keep using it only if the two agree.

*Why:* 16 Opus implementers used about 950 million input tokens, 36 % of the build's 2.64 billion. 22 Sonnet implementers used 173 million.

## Waves

- Write the plan in the shapes the tools read: `## Wave <n>` headings (or a wave list the pre-flight passes as `--wave`), `### Task <id>: <title>` sections, and a `**Files:**` paragraph per task listing what it creates and modifies. `wave-overlaps.mjs` reads all three, and moneytracker's `scripts/sdd/task-brief.sh` cuts a brief at the next heading of the same level.
- Find overlaps before dispatch: list the files each planned task touches and each open branch's changed files; tasks that share a file go in different waves. A shared types file has one owner per wave; others add an optional field only through a manager-approved ROUTE line. *Why:* in the MoneyLover build, a types file changed four times mid-wave.
- Order tasks by real dependencies only, so independent tasks can start early. Pulling three tasks forward kept the agents busy while dependent tasks waited.
- The task that adds a dependency merges last in its wave. Its merge installs additively in the main checkout (`npm install <package>`, never `npm ci` or `npm prune`), only while no other agent is working, and then checks for missing packages (moneytracker: `npm ls --all`). Agents' worktrees share the main checkout's `node_modules`, and one install there once broke every agent's gate at once.
- An independent side feature goes on its own branch beside the build. Balance corrections were built that way in about an hour.
