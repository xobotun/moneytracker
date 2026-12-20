# general-manager-2026-12-09 (received 2026-12-20)

Retro from general-manager-2026-12-09 (session 301ae90d, 2026-12-13 to 12-14). It covered MTKR-278's UX run, MTKR-38, the artifact archive, the 28-ticket Ready For Claude batch, and Pavel's first real import (MTKR-288, 306, 307, 310, 312). Handover: docs/plans/2026-12-14-general-manager-handover.md.

## GOOD
1. Independent reviews on sync, money, tags, budgets and import writes caught real bugs before merge every time; asking each reviewer to force the fix off and see the test fail made the verdicts trustworthy. Examples:
   - MTKR-171: Save refused after a tag merge on another device, a regression.
   - MTKR-123: withheld tax counted as a "refund".
   - MTKR-288: a note-only keep turned a guess into a choice; "Save now" leads lost; `kept_lines` outlived Remove file. That took three review rounds.
   - MTKR-306: the wrong currency in the dialog's question.
   - MTKR-298 and 300: confirmed that no write path gets past the refusal.
2. A sorter pass before the batch (scratchpad tickets/plan.md) paid off.
   - It sorted 28 tickets in about 6 minutes: waves of at most four with no shared files, story IDs reserved per ticket, `needs-pavel` with options, `already-done` with evidence.
   - Reserved IDs meant no ID clash across about 20 branches.
   - It caught MTKR-35 as already working and MTKR-218 as not reproducible, and flagged MTKR-245/246 and 120 as schema work for Pavel first.
3. Builders stopping instead of guessing saved bad builds.
   - MTKR-288 bullet 1 stopped on `assertParts` and Pavel's own §2.2 decision.
   - MTKR-42 stopped because the samples could neither confirm nor refute its condition.
   - MTKR-286 stopped on picture deletion across synced devices.
4. Counts-only reproduction over `report-samples/` (MTKR-306) found the real story: the spread worked, and lines were waiting on the fee question. It also found a real gap: 0 of 419 kept edits followed after a CSV was added.
5. Calls pages with answer boxes, read back through ArtifactData, got fast answers:
   - the MTKR-278 triage page: four proposals in minutes;
   - "Ticket Batch Calls": five answers overnight;
   - "Savings Income Call".
6. A separate vetting agent over the artifact archive looked at all 72 images and found a real card's last four digits in an archived answer. It was redacted, and the branch was squashed so the digits never entered history.
7. Headless browser final checks with two production builds found MTKR-301, Reload doing nothing on an uncontrolled page, and MTKR-309's other-tab reload, before Pavel did.
8. One merger per batch through `merge-task.sh`, rebasing story conflicts itself, merged about 30 branches with no bad merge reaching `main`.
9. A handover file plus a cross-session SendMessage worked; the next manager picked up at once.

## BAD
1. Worktree-isolated agents couldn't run `merge-task.sh` in the main checkout: the sandbox refused `cd` and `git -C`.
   - This hit the first-run builder, the archive agent and the category-order builder on 2026-12-13, each costing a round trip.
   - Yet the MTKR-38 agent in a worktree did merge earlier that day: the behaviour is inconsistent.
2. Load: four or more builders running full suites drove the 1-minute load to 25–40, once with about 87 vitest processes.
   - Gates timed out on `story-coverage.spec.ts`, `test-zones.spec.ts`, `gate.spec.ts`, `SpreadDialog` PILE-08.9 and ACCT-03.11.
   - Mergers waited out their 10-minute load windows, and the wave 1 merger needed three gate runs for MTKR-137.
3. Finished agents left background tasks running (Monitor or wait loops). I had to TaskStop about six of them after their reports, and they held worktree locks.
4. Merge-order conflicts:
   - The pickers branch merged before first-run, so `AccountPicker.vue` conflicted, the merger skipped as briefed, and two extra agent runs followed.
   - Category-order and list-prefill each needed a "wait for first-run, then rebase" round.
5. A merger committed conflict markers into `docs/stories/app.md` (the MTKR-139 rebase) and then a fixup commit. I had to grep `main` for markers.
6. A test our own fix introduced, ACCT-03.11 (MTKR-278 first-run, 2026-12-13), was flaky.
   - The first fix (MTKR-293, polling `aria-expanded`) treated the wrong cause.
   - The real cause, found 2026-12-14: the frozen `Date` plus Vue's event invoker skipping a handler attached at or after the event's timestamp.
   - It failed 5 of 5 times alone and passed in its file only by a stale cached "now".
   - Cost: two builder rounds and four or more gate retries.
7. I mis-rated a final-check finding. The browser check found that Reload does nothing on a first visit; I filed it as Backlog (MTKR-301) and pushed MTKR-283 anyway.
   - Pavel hit it in production within an hour, because Ctrl+F5 makes every page uncontrolled.
   - Fixing it then surfaced MTKR-309: other tabs reloading and losing unsaved edits.
   - Cost: Pavel's attention, two builds and two reviews.
8. MTKR-312 is a data bug the 288 build missed: Save allowed an interest line while its fee question was open, and the dialog kept a single net part. Pavel saved 10 such rows during his real import and now needs a four-step recovery.
9. MTKR-123's builder widened the ticket into a new counting rule (GAUGE-03.8: any non-earnings income into a savings account counts as saved). It took a review round plus a calls page.
   - My page's wording ("gifts, opening money count as saved") misframed it.
   - Pavel replied "Sorry if I misunderstood…" when he hadn't.
10. A four-question AskUserQuestion of diagnostics for MTKR-306 was rejected by Pavel; he found the answer himself a minute later.
    - The MTKR-306 debug run took about 68 minutes and 468k tokens before that one-line answer ("it was asking about the withheld tax") arrived.
    - The run did also find a real gap (B).
11. The archive agent checked only a sample of screenshots despite the brief's sensitive-data rule; a separate full vetting pass was needed.
12. YouTrack ticket handling:
    - A builder filed MTKR-294 under the wrong epic, and the MCP tools can't remove a parent, so Pavel had to click.
    - I told Pavel a follow-up would be MTKR-285 before creating it; it became MTKR-287, and I had to correct a running merger.
13. Builders often skipped "undo the fix and see the test fail" (MTKR-139, 290, 310). Reviewers had to do it.
14. Context: the session reached 79 % and handed over. The handover file was already stale on MTKR-306 when sent, so I corrected it in the cross-session message.

## IMPROVE
1. Briefs:
   - `build-brief.md` should say builders in worktrees never merge: they stop after `git rebase main` and the checks.
   - `merge-brief.md` should say mergers are started without isolation.
   - Evidence: BAD 1. Also add it to the feature-build-playbook manager brief.
2. `build-brief.md` §5 should say builders run only scoped specs plus the files they touched, and leave the full suite to the gate. The coordinator caps builders that run full suites at two at once. Consider a load-aware semaphore in `scripts/` that waits for load below 12 before `test:unit`. Evidence: BAD 2.
3. `build-brief.md` §7: before the final report, stop every background task you started, so `TaskList` shows none. Evidence: BAD 3.
4. `merge-brief.md` 4b: when two queued branches touch the same code file, the merger rebases and resolves keeping both sides, if each side's intent is clear from the commit messages. It then runs the conflicted files' specs, instead of skipping. Evidence: BAD 4.
5. Add a `scripts/gate.sh` step, or a check in `merge-task.sh`, that fails on `^(<<<<<<<|=======$|>>>>>>>)` in tracked files. Evidence: BAD 5.
6. `build-brief.md` §5: every new or changed test must pass alone (`-t "<title>"`), in its file, and ten times under load before reporting. In CLAUDE.md, point at the frozen-clock note (already added) and MTKR-311. Evidence: BAD 6.
7. Global CLAUDE.md or the playbook: a defect found by a final check in a path that runs before the user can act (update, reload, startup, sync, import writes) blocks the push. Only cosmetic findings go to Backlog. Evidence: BAD 7.
8. `build-brief.md` §4: a builder never adds a counting, storing or refusing rule the ticket didn't name; if the fix needs one, stop and report. Evidence: BAD 9.
9. Calls-page template (playbook): each option states "what stays the same" and one example per case it changes, so a narrow change isn't read as wide. Evidence: BAD 9.
10. Global CLAUDE.md "Calls": before a long investigation of a user-reported symptom, ask the user one short chat question about what the screen says, rather than a multi-question dialog. Calls stay on pages. Evidence: BAD 10.
11. CLAUDE.md "Artifacts" line and memory `archive-artifacts-in-repo`: every image and every `db/` answer is vetted before an archive commit, by an agent other than the archiver. Evidence: GOOD 6, BAD 11.
12. `build-brief.md` and the playbook: the coordinator names the epic for any follow-up ticket a builder files; nobody quotes a ticket ID before it exists. Evidence: BAD 12.
13. Playbook handover template: write the handover at about 70 % context, update it at send time, and send changes since writing in the message. Evidence: BAD 14.

## ALREADY CHANGED in the session (don't duplicate)
- Memory: `archive-artifacts-in-repo.md`, `worktree-agents-cannot-merge.md`, plus their MEMORY.md lines.
- Repo CLAUDE.md:
  - the "Artifacts" Workflow line (merge 259f11e8);
  - the `src/syncRefresh.ts` note that an open transaction edit re-reads its row (b3ca627c);
  - the "A frozen clock and Vue events" bullet after the journey helper (f88a42ca).
- Docs: `docs/artifacts/` with README, 19 archived pages plus three later ones; the handover doc.
- Tooling tickets: MTKR-293 (fixed), MTKR-311 (the harness ticks the frozen clock on dispatch, Ready For Claude).
- No changes to `scripts/`, the hooks, the ticket-pipeline briefs or the feature-build-playbook skill.
