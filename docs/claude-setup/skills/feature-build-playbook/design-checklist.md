# Design checklist

Part of feature-build-playbook. The brainstormer answers these questions in the design, as a short section of its own, before the plans are written. An answer of "not applicable" needs one sentence saying why. The pre-flight checks that the plans follow the answers.

Each question names what went wrong in the Import build when nobody asked it.

## Questions

1. **Where does each piece of data live?** Name the database, table or storage for each piece, and say whether it is device-local or synced.
   The Import build needed a second database for its review only after Task 1 had merged, so Task 2 was re-specified twice.

2. **Does it sync, and if it does not, can it still leak into an upload, a hash or a merge?** Check every sync path, including whole-database uploads.
   Staged files would have ridden along in whole-database uploads; nobody noticed until the build.

3. **Does it survive a reload?** Also consider a crash in the middle of a write and an app update with work in progress.
   Ask what the user finds when they come back, and what has been written by then.

4. **What happens with two tabs open at once, or two devices?** Say which copy wins, what the other tab sees, and when it reads again.
   Two open tabs were never designed. A second tab's stale copy overwrote staged choices, which caused duplicate transactions and lost picks, the worst bugs of the final review.

5. **How does a file arrive on a phone or leave it, and where does it stay afterwards?** Consider the share sheet in both directions, the file picker and a download, and whether the user can get the file back later.
   Android's share target and "files kept on the device" arrived from Pavel mid-build.

6. **What works offline?** Include the first visit, and say what needs the network.
   Lazy-loaded code, such as a PDF reader or a lookup table, must be cached before it can work offline.

7. **Which existing features does it touch, and what does each one need from it?** Examples: balances, budgets, corrections, sync, Undo.
   Opening money turned out to need balance corrections, which were found late and built as a side branch.

8. **Where does the design depart from the project's house rules (CLAUDE.md)?** Name each departure. When a fact about the project's state matters, such as whether real data exists yet, ask Pavel instead of inferring it.
   An inferred "the app holds real data" put "new migrations only" into the design and both plans, against CLAUDE.md, and Pavel had to correct it.

## How the answers are used

- The plans cite the answer a task depends on (for example "design §Data: device-local, never synced").
- The pre-flight scan reports a task that contradicts an answer as blocking or important.
- A late requirement from Pavel gets checked against the same eight questions before it is routed into the plans. Before the GO, amend the design and the plans and then run the pre-flight. Once the build runs, hold only the one task it touches; do not stop the whole wave.
