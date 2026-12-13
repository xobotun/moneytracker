# Budgets: UX review fixes

**Status:** Tasks from the black-box UX review of 18 Nov 2026 (build `budgets` @ 94a5578), triaged by Pavel the same day: 35 fix, 1 won't fix, 1 to discuss. Written by budgets-brainstorm for budgets-implementer-manager-2. Points marked *(my call)* were decided here, as the design's owner, where Pavel's comment left a choice open; he can veto them.
**Sources:** the review page [../artifacts/2026-11-18-budgets-ux-review/index.html](../artifacts/2026-11-18-budgets-ux-review/index.html) (published copy: https://claude.ai/artifact/QWAtbDb4aba3ont74YiKpF; each finding's steps, screenshots and doc citation; Pavel's verdicts and comments in its database, collection `answers`, ids `finding-<slug>`, saved as [../artifacts/2026-11-18-budgets-ux-review/db/answers.json](../artifacts/2026-11-18-budgets-ux-review/db/answers.json)). Each task below names its finding slug, so the details are one search away.
**Design changes** made by these decisions are listed in §8; fold them into the budgets design on the `budgets` branch as you build them.

---

## 1. Shared components, used app-wide (build these first)

Pavel asked for one widget per job across the app (memory "same-widgets-across-app"). Several fixes below depend on these.

1. **One transaction row everywhere.** The Transactions page's row is the reference (memory "transactions-look-uniform"). Extract it into a shared component and use it on a budget's page, in "Count a transaction in…", in the Spread dialog's header, and wherever else budgets show a transaction. Pavel calls a transaction that looks different in two places "a major flaw" (`spread-name-differs`, `count-in-list-context`, `scheduled-changes-invisible`).
2. **The Transactions page's filter, reusable.** Extract the filter from the Transactions page and use it in "Count a transaction in…" (`count-in-list-context`).
3. **A two-state toggle with its own words for each state.** For rule conditions it reads "when" and "not" in front of the condition, instead of one "not" switch that is always shown (`empty-block-counts-nothing`). Reuse it wherever a switch has two named states.
4. **An "(i)" info widget**: a small button that shows a short explanation on hover, focus and tap (phones have no hover). First use: the group total (`together-less-than-sum`); also the limit suggestion's caption (`suggestion-unexplained`) where there is no room for a visible caption.
5. **Refused saves, one pattern** (`errors-out-of-view-phone`): scroll the first invalid field into view, focus it, mark the field itself (not only red text), and repeat a one-line summary next to the footer buttons. The transaction dialog already moves the focus to a refused field; use one shared helper for both.
6. **Unsaved changes are not lost on close** (`escape-discards-edits`): Escape, the close button or Cancel on a form with changes asks "Discard your changes?". Later (a separate task, not now): an Undo after discarding, like other undoable actions in the app.
7. **Dates without a year** (`date-field-iso`): add a second date setting in Settings for dates shown without a year ("12 Nov" / "Nov 12"); the existing setting keeps covering full dates. Every date shown without a year follows it.
8. **The colour-and-icon picker** (`group-vs-budget-look`): one component, the same order and the same custom-colour picker in the group dialog and the budget dialog.

## 2. A budget's page

- **"Allotted" instead of "Available"** (`available-reads-as-left`). The row that holds limit + pile + moves is called "Allotted". Add one plain verdict, "Available N" or "Overspent N", coloured like the gauge.
- **Numbers in the dial** (`dial-without-number`, `available-reads-as-left`). The middle of the dial shows the verdict ("Available 120.00€" / "Overspent 241.96€") with "spent of limit" under it. Name the two ticks (pace, limit) on hover and focus.
- **Income budgets speak about income** (`income-uses-spending-words`). The budget's "what it counts" already marks an income budget (flow `income`), and its limit kind marks a target or a cap, so no new field is needed. Switch the labels by both:
  - income or transfers into accounts, **"at least" (a target, the default)**: "Received so far" ("Saved so far" for transfers into accounts), "Expected later", "Target", "Still to reach N" (target minus received, never below 0) or "Target reached"; no "Left per day";
  - income or transfers into accounts, **"at most" (a cap)**: the same "Received so far" / "Saved so far" and "Expected later", then "Cap", "Room left N", or "Over the cap by N" in red; no "Left per day". The cap stays a real choice (Pavel, 18 Nov, picked "Caps allowed, own words"): a mini-job's monthly earnings limit, the tax-free allowance for interest, a yearly cap on payments into an account;
  - spending, **"at least"** (a minimum to spend, e.g. at least 50 € a month on books, or using up a meal-voucher card before it expires; the form already offers it): "Spent so far", "Booked for later", "Target", "Still to spend N" or "Target reached"; no "Left per day" *(my call, the symmetric case; Pavel can veto; accepted by Pavel, 18 Nov)*;
  - the dial's colours and the carry-over keep following the limit kind, as the engine already does.
- **Closed periods look closed** (`closed-period-labels`). A second set of labels for a period that has ended: "Spent", the limit, and the verdict with its amount ("over by 991.39€"); no "Booked for later", "Pace" or "Left per day". Say plainly, in visible text, that the period has ended ("This period ended on Sep 30"); the generic "Showing Sep 14 – Sep 30" banner is not enough.
- **The rule line is labelled** (`rule-summary-unlabelled`): "Counts: Demo Food". For an envelope: "No transactions counted during this period" (Pavel's wording).
- **Amount and missing rate on separate lines** (`rate-note-wraps`): "≥ 138,419.86€ / 3,000.00€" on one line, "no DEMO → EUR rate" below it.
- **History as a compact table** (`history-rows`): one header row; the verdict coloured, with its amount ("over by 1,139.71€", "within, 81.10€ left"), placed close to the numbers, not at the far right on a PC; the dates that open a period look like links. Every clickable thing looks clickable (memory "clickable-must-look-clickable").
- **Scheduled changes are visible** (`scheduled-changes-invisible`): on the page, under the number they change, "A change on Dec 1 still sets 200.00€."; the same faint note under the field in the form; upcoming changes at the top of History.
- **Transaction rows** (`transaction-row-actions`): use the shared row (§1.1). On a PC the two actions sit inside the row, on the same line. On a phone they move behind a row menu (⋯).
- **Transactions kept out by another group can be counted in** (Pavel's question under `transaction-row-actions`). Rows left out by hand already offer "Count it again". "Kept out by Personal: 82.51€" opens into its rows, and each offers "Count in this budget", which forces it in (forcing wins over keep-outs, design §4.7) *(my call)*.
- **"Back to the rule" can be undone** (`back-to-rule-no-undo`): the same Undo toast as removing a move.
- **A link back to Budgets** (`no-back-link`, raised by Pavel to Moderate): a back link in the page header, on the phone too.
- **Period arrows** (`journey-period-dead-end`, `envelope-leftovers`), *(my call, between Pavel's suggestion and the docs)*:
  - A budget with a one-off period (a date range or a journey) or no period has **no Previous / Next arrows**: it has one period. Opened on a date outside it, the page shows that one period with the closed or future labels, plus a note "Counts only Sep 14 – Sep 30".
  - A recurring budget on a date it does not count (before its start, or while archived) keeps the docs' behaviour: Previous goes to the latest period before that date, Next to the first one after, and the button names its target ("‹ Sep 14 – Sep 30").

## 3. The budget form and the rule editor

- **An empty block** (`empty-block-counts-nothing`): an empty block is refused on Save with "This block is empty: add a condition or remove it." next to it (through §1.5), and a new block opens with a placeholder row "Pick a condition…". Conditions use the toggle of §1.3.
- **A new budget's start** (`first-period-prorated`, decided by Pavel): it defaults to the **start of the picked period's range that holds today**, for every kind of period, so the first period is never cut short by default (an existing "every 14 days" period or a trip under way included). It is today only when the budget has no period, when no range holds today, or when the period is made new in the form: a period kind that needs a start date of its own (every N days, a chain of 7-day weeks, a date range) then gets today as its anchor or range start. This reads Pavel's "Only the period variants that explicitly require a starting date should by default start today" together with his 14 Nov answer ("If a budget joins an existing period, do not relaunch it") *(ruling by budgets-implementer-manager-2, confirmed by budgets-brainstorm, 18 Nov)*. The live count in the form uses the same start as the gauge.
- **The live count mentions keep-outs** (`live-count-vs-page`): "33 transactions in this period, ≈ 1,024.47€; 82.51€ of it kept out by other rules" (Pavel's wording: several budgets may keep a transaction out).
- **The suggestion says where it comes from** (`suggestion-unexplained`): a short caption under "Use 1,560.00€": "median of the last 6 periods", or the "(i)" widget where there is no room.
- **The save pop-up explains itself** (`scope-popup-no-consequences`): its title names what changed ("Limit 150.00€ → 250.00€"), and **after the list of choices, before the buttons**, one line explains the chosen one ("Past periods keep the old limit.", "The next period goes back to the old limit.").
- **A looping budget is shown, disabled** (`picker-cycle-late`): in the condition picker it stays in the list, disabled, with the reason beside it, so the user sees nothing broke. Budget items read "Demo Food's rule", so they never share a label with the category Demo Food.
- **An envelope gets "No period"** (`envelope-leftovers`): picking "Nothing: an envelope" switches Period to "No period" (as a derived value the user can change).

## 4. The Budgets page

- **Group rules on the group header** (`group-rules-invisible`): small chips, "Once · keeps out below", as the design mock-up showed.
- **The group total explained** (`together-less-than-sum`): the "(i)" widget next to "Together": "Each transaction counted once."
- **Hidden budgets are counted** (`archived-count-zero`): "Archived budgets (0 · 1 hidden)", and "Show hidden" reachable without opening an empty section.
- **A new budget comes into view** (`add-budget-no-feedback`): after Add budget, scroll to the new row **instantly** (no smooth animation, Pavel) and highlight it briefly.
- **The date field** (`date-field-iso`): the label shows the date in the user's format ("12 Nov", through §1.7); the picker keeps ISO while typing.
- **Reorder mode** (`reorder-primary`): "Done" is the primary button, "Add group" secondary.
- **Phone header** (`phone-header-labels`): Sort and Reorder follow the same label rule, and the pressed Sort has a clear pressed state.
- **A date in the past or future shows the page as it was, or will be, on that date** (`pre-start-layout-jumps`, Pavel: to discuss): the groups, the order and the amounts in effect on that date, with a visible note: "Order, groups and amounts as on Jul 15." Budgets that had not started yet, or were archived, on that date: Pavel asked "Don't show?". Decided (Pavel, 18 Nov: "looks good. Maybe even separate that 6 are further in the past, and 2 are from the future"): leave them out of the groups, and list them at the bottom in two collapsed lines, so nothing disappears silently: "6 budgets ended before Jul 15" (archived by then) and "2 budgets start after Jul 15" (not started yet). A line with nothing in it is not shown.

## 5. Moves and spreads

- **The remainder follows** (`spread-no-remainder`): the last share is the total minus the others, faint until typed over; the error shows only when every share is typed.
- **Moving money for an overspent budget** (`move-from-overspent`, decided by Pavel): when the budget whose page opened the dialog is over, the move defaults **into** it; Swap stays for the rare opposite. Each side shows its state ("Demo Food: over by 241.96€"), and the budget lists show what each budget holds.
- **The spread names the purchase as its row does** (`spread-name-differs`): through the shared row (§1.1).

## 6. Periods

- **Starting a new period** (`new-period-runs-44-days`; Pavel: the real risk is turning a weekly period into a fortnight). Before Start, the dialog shows the resulting dates and limits. By default the new period ends where the current one would have ended, and both pieces are prorated like any cut-short period ("Nov 1 – 17: 141.67€; Nov 18 – 30: 108.33€"). A second choice runs one full period from the new start ("Nov 18 – Dec 17"). In both, the period after returns to the period's own rule *(my call: how long the restarted period runs)*. Limits follow the engine's rule that a period takes the settings in effect on its first day; there are no per-day limits inside a period. So with "One full period" from Nov 18, a "this period only" limit of 250.00€ for November covers all of Nov 18 – Dec 17, and a change scheduled for Dec 1 applies from the period after. The dialog previews it before Start ("Nov 18 – Dec 17: 250.00€"), so the user can pick the default instead *(ruling by budgets-implementer-manager-2, confirmed 18 Nov; it replaces an earlier wording here that no reading of the engine could satisfy)*.
- **Weekend days only when they matter** (`weekend-days-irrelevant`): the period dialog shows the weekend days only when the start moves off a weekend (previous or next working day). First check the period code: if it uses the weekend days in any other case, keep them shown there.
- **The period's Archive button** (`two-archive-buttons`, won't fix the wording): give it the same icon as the budget's Archive button.

## 7. Order of work *(my call)*

1. §1.1 and §1.2 (the shared transaction row and filter), then §1.5 and §1.6: most other fixes sit on them.
2. The Moderate and Major findings: `empty-block-counts-nothing`, `errors-out-of-view-phone`, `journey-period-dead-end`, `new-period-runs-44-days`, `first-period-prorated`, `available-reads-as-left` with `dial-without-number`, `income-uses-spending-words`, `scheduled-changes-invisible`, `transaction-row-actions`, `spread-no-remainder`, `escape-discards-edits`, `group-rules-invisible`, `live-count-vs-page`, `closed-period-labels`, `no-back-link`.
3. The rest (Minor and Polish), with §1.3, §1.4, §1.7 and §1.8 as they come up.

Pavel did not cover these in the review: Unarchive, Add group and End group, "keep out of the chosen groups below", saving a spread, a move between two periods of one budget, a transfers-into-accounts budget, period kinds other than monthly, "Show 12 more", and the desktop side of the off-screen errors. Test them as you pass by.

## 8. Design changes to fold into the budgets design

- §7: a new budget's start defaults to the start of the current period; only kinds with a start date of their own default to today (replaces "starts on the day it is created").
- §6.4: what a manual start does to the current period's length and limits (§6 above).
- §10.1: a date view shows the arrangement and amounts as on that date, with a note, and the budgets not running then in two collapsed lines (ended before the date, starting after it).
- §10.2: no period arrows for one-off and no-period budgets; recurring budgets on a date they don't count step to their nearest periods; closed-period labels and the "ended" note; transactions kept out by another group can be counted in.
- §11: "Allotted" for limit + pile + moves; the verdict "Available N" / "Overspent N" in the dial; income and transfers-into-accounts wording; the closed-period label set.

## 9. Open for Pavel

Nothing left. The question on budgets not running on a past or future date (`pre-start-layout-jumps`) was answered on 18 Nov: two collapsed lines at the bottom, ended before the date and starting after it (§4).
