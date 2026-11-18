# Pattern inventory: what "consistent" means in this app

The consistency review compares how each page does the same job. This file lists the jobs (patterns), the rule or reference for each, and how to check it. Sources are cited: **CLAUDE.md** (its "UI rules" section, checked 2026-11-18), **Pavel** (his triage comments on the budgets UX review, 2026-11-18, read from the review page's `answers` collection), or **(this skill's default)** for conventions this skill proposes that nobody has confirmed yet; never cite Pavel for those. When CLAUDE.md, the docs or Pavel say something newer, they win over this file; fix this file in the same change.

A pattern's **reference page** is the page whose version the others should match. Where none is named, the inventory itself decides: pick the version that follows the rules below, and say so in the finding.

## Contents
1. Entities shown in rows (transactions first)
2. Money and dates
3. Buttons and links
4. Dialog anatomy
5. Pickers, toggles, info hints
6. Derived values
7. Feedback: empty states, errors, toasts, Undo
8. Navigation
9. Wording
10. Phone, themes, privacy, keyboard
11. Severity calibration

## 1. Entities shown in rows

| Pattern | Rule | Check |
|---|---|---|
| Transaction row | The Transactions page row is the reference everywhere: same label, same category line, same converted "≈ €" amount, same layout (Pavel: "We need to show transactions as uniformly across the app as we can"; a dialog naming a purchase differently from its row is "a major flaw"). | Put the same transaction side by side: Transactions page, every list or picker that shows it, every dialog header that names it. |
| Transaction pickers | A list where the user picks transactions reuses the Transactions page's filter (Pavel, on "Count a transaction in…"). | Compare search and filter controls. |
| Row actions | On a phone, occasional row actions sit behind a menu; on desktop they fit in the row itself, not on a line of their own (Pavel). | Measure row height; count repeated buttons per row. |
| Other entity rows (accounts, tags, budgets) | One row anatomy per entity wherever it appears (icon, colour, name, secondary line, amount on the right) (this skill's default, extending Pavel's transaction rule). | Find each entity on every page that lists it. |

## 2. Money and dates

| Pattern | Rule | Check |
|---|---|---|
| Money | `formatMoney` / `formatApprox` style: symbol placement from the currency's format (EUR after: "154.30€"); converted amounts carry "≈"; a total with a missing rate is a bound ("≥ …") naming the missing pair (CLAUDE.md, Money). On a phone the missing-rate note goes on its own line, not inside "X / Y" (Pavel). | Probe `money` samples per page; look for "€154.30" or bare converted amounts without "≈". |
| Dates | Labels follow the date-format setting; ISO is fine inside a date picker's field, with a human label ("12 Nov") beside it; dates that need no year drop it (Pavel; he asked for a second setting for year-less dates). | Probe `dates`: more than one family on a page (e.g. "Nov 18" and "3 Nov") is a lead. |

## 3. Buttons and links

| Pattern | Rule | Check |
|---|---|---|
| Every action is a PrimeVue `Button` | Never a bare icon or plain text with a click handler; custom pickers need a visible hover state (CLAUDE.md). | Probe `pointerNonButtons`. |
| Clickable looks clickable | A text-style Button that reads as plain text breaks the rule; links in text or tables need link styling or a chevron (Pavel: "make all clickable elements shown as clickable"). | Probe `looksLikeText`, `linksWithoutCue`; hover by eye. |
| Icon buttons | Label shown from `md` up, icon only below; `aria-label` names the target ("Edit Cash") (CLAUDE.md). Neighbouring header buttons follow the same rule (budgets: Sort lost its label on a phone, Reorder kept it). | Probe `iconOnly` at 1440 (should be empty) and at 390. |
| Primary button | One primary per view, on the expected next step (Done, Save), not on a side action (this skill's default; Pavel marked the budgets Reorder case, Add group primary and Done secondary, as Fix). | Probe `primary`. |

## 4. Dialog anatomy

| Pattern | Rule | Check |
|---|---|---|
| Footer | Destructive or archive action on the left with its icon; Cancel then the primary action on the right (this skill's default, taken from the budget form); the same icon for the same action everywhere (Pavel kept "Archive" wording in a nested dialog but asked for the icon). | Probe `dialog.lastButtons` on every dialog. |
| Field order | Same order for the same fields in every dialog (group and budget dialogs had Colour/Icon swapped; Pavel: "Try to use the same widgets across the app"). | Compare dialogs that share fields. |
| Only relevant settings | A form shows a setting only when it has an effect (Pavel: "forms should show only relevant settings"). Check first whether the setting really has no effect. | Change the controlling option and watch what stays. |
| Errors | A refused Save scrolls the first invalid field into view, focuses it and highlights the field itself, not only red text (Pavel). | Probe `dialog.errorsOutOfView`, `firstInvalidInView`, `focus` right after a refused Save, at 390 px with the dialog scrolled down. |
| Unsaved changes | Escape, the close button and Cancel do not silently throw away edits: ask, or offer Undo (Pavel: "there should be an 'undo' action later, as with categories"). | Change a field, press Escape; repeat with the close button and Cancel. |
| Escape and focus | Escape closes the dialog and focus returns to the button that opened it (budgets pages plan, checked working). Known app-wide issue: a focused closed PrimeVue Select swallows Escape (TASKS.md on the `budgets` branch, "Known issues"). | Keyboard pass. |

## 5. Pickers, toggles, info hints

| Pattern | Rule | Check |
|---|---|---|
| Colour and icon pickers | One picker, one order, the custom colour option everywhere (Pavel, memory "same-widgets-across-app"). | Open every dialog that picks a look. |
| Two-state toggles | A reusable toggle with a word for each state ("when" / "not") instead of a bare "not" switch (Pavel). | Find switches whose label only describes one state. |
| Info hints | One reusable "(i)" widget for explanations, e.g. why a group's "Together" total is less than the sum of its rows (Pavel). A phone has no hover, so a `title` alone is not an explanation there. | Find explanations that live only in `title`; find totals that differ from the visible sum. |
| Disabled options | Show an option the user expects but cannot pick, disabled with the reason beside it, rather than hiding it or refusing after the click (generalised from Pavel's comment on the rule loop in the condition picker). | Try the forbidden choice. |

## 6. Derived values

The app fills in some values (rates, a split remainder, a prorated limit, a projected pile). Such a value is about 20 % fainter, its hover or focus names its source, typing over it makes it typed, and a small reset button brings it back (CLAUDE.md, with the transaction dialog's exception). The same derivation should look the same on every page: a remainder that the transaction dialog fills in should not be left for the user to type in another dialog (budgets Spread dialog).

Check: probe `faintValues.withTitle` / `withoutTitle` (faint without a source is a lead); type over a derived value and look for the reset.

## 7. Feedback: empty states, errors, toasts, Undo

| Pattern | Rule | Check |
|---|---|---|
| Empty state | One sentence that explains the page, and the first action as a button (this skill's default; the budgets empty state is the model). | Fresh origin before loading demo data. |
| Toast with Undo | "<Thing> removed / started", an Undo button with its shortcut, a 10 s countdown (budgets moves and new periods). Comparable actions offer the same Undo (Pavel wanted it on "Back to the rule"). | Script the action and the Undo in one call (the toast expires in 10 s). |
| After creating something | The new item comes into view at once, scrolled to instantly, not with a dramatic animation (Pavel), and is briefly highlighted. | Create at 390 px where the list is long. |
| Defaults | Defaults follow the likely intent (Pavel: a move opened from an overspent budget goes into it; a new budget starts at the start of the current period; only period kinds that need their own start date start today). | Open each "new" form from different contexts. |

## 8. Navigation

| Pattern | Rule | Check |
|---|---|---|
| A way back | Every page reached from a list has a visible way back to it, on a phone too (Pavel raised "no back link" to Moderate). | Open each detail page at 390 px. |
| No dead ends | Previous / Next and date steppers never leave the user on a screen where every arrow is disabled while more exists (budgets trip pages). | Step past the first and last item. |
| Shown date or state | A view of the past or future says so plainly and offers the way back to today; a closed period is visibly closed, not just "Showing X – Y" (Pavel). | Step dates on every page that has them. |

## 9. Wording

- Labels follow the entity's kind and state: income is "received", not "spent"; a closed period is "spent", not "spent so far"; a derived flag is fine to drive this (Pavel).
- A number that differs from what the user would compute (a group total, a live count that leaves out kept-out rows) says why, in the UI ("82.51€ of it kept out by other rules", Pavel's wording).
- Name things by what the user recognises; a label that only makes sense from the code ("Available" for limit + pile) is a finding even when the docs chose it (Pavel renamed it "Allotted").

## 10. Phone, themes, privacy, keyboard

- One phone width: below `md` (768 px); no `sm:` / `lg:` / `xl:` layout differences (CLAUDE.md). A container variant (`@container`, `@5xl:`) may size a part by its own width within the PC layout, as a budget's row actions do (labelled from 64 rem of list width, behind the ⋯ menu below). Check 1440 and 390; nothing scrolls sideways at 390 (probe `layout`).
- Dark mode: every page and dialog, tints and gauges included.
- Hide amounts (Settings): every amount shows "•••", and none leaks through a `title` or `aria-label` (check with an evaluate over `[title], [aria-label]` for digits with decimals).
- Keyboard: Tab reaches every action; Escape closes; focus returns.

## 11. Severity calibration

Fix the scale before the first click and use it unchanged in the report:

- **Blocker:** stops the user finishing a task, or loses data for good.
- **Major:** wrong totals, a dead end, or a silent failure in a normal flow. Examples from the budgets review: an empty rule block that silently makes a budget count nothing; a refused Save whose error is out of view on a phone; period arrows that leave the user stranded; a restart that made a 44-day period.
- **Moderate:** misleads or slows the user often, but they can recover alone. A missing way back is at least Moderate (Pavel). A transaction shown differently in two places was called "a major flaw" by Pavel: rate it Moderate at least, Major when it makes the user doubt which record they are acting on.
- **Minor:** friction or inconsistency a regular user learns around.
- **Polish:** a visual or wording detail.
