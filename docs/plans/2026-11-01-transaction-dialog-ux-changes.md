# Transaction dialog: UX changes

**For:** the agent building the transaction dialog.
**Pair with:** [`2026-11-01-transaction-dialog-mockup.dc.html`](2026-11-01-transaction-dialog-mockup.dc.html) (frames 2a–2e; it renders only in Claude Design, but its text and inline layout can be read) and [the design doc](2026-11-01-transaction-dialog-design.md).
The design doc stays the source of truth for behaviour. This file lists only what changes and why. Anything not listed stays as the doc says.

## Read this first

The mockup uses a dark design system so the layout is easy to judge. **Do not copy its colours, font or icons.** Use the app's PrimeVue Aura theme (light and dark), PrimeIcons, PrimeVue `Button`s and the existing look for derived values. Take the layout, order, wording and behaviour.

## Your calls I keep as they are

Kind switch with unsigned amounts; pre-filled account; "now" as the moment the dialog opened; smallest circle wins; five nearby places within 500 m; new tags created on Save at the top level, with a new place taking the position and merchant and a new merchant taking the category; archived match offered instead; both split warnings shown; unbalanced parts block Save; edit mode leaves parts alone; inline delete question then a 10-second Undo; "." and ","; the rate-gap note; Merchant behind a button on incomes and transfers; no journey on transfers; the journey switch on the Journeys tab; Home leaves the navigation; amount keyboard under Settings → Money.

## Changes

### Phone layout (2a)
1. **Save at the bottom, full width, above the keyboard; ✕ at the top left.** Save is the one action at the till, so it goes where the thumb is.
2. **The kind switch replaces the title in new transactions.** "New expense" just repeats the switch. Keep the title for screen readers.
3. **The amount is the largest thing on screen, with a faint − or + from the kind** (none for transfers). The amount is still typed without a sign; the mark makes the direction visible.
4. **The account sits on one line under the amount** ("from Revolut EUR · last used"). Tap to change it.
5. **When, Place, Tags, Note and Accounted for become a row of chips showing their current values.** A filled chip shows the value (faint if pre-filled); an empty one is an outlined "+ Tags". Tapping a chip opens that field. *Why:* the doc's field list doesn't fit above the phone keyboard. With chips, the till case (amount → Save) has nothing below the fold, and the derived values are still visible to check.
6. **Field order on the phone:** amount, account, merchant, category, chips. The journey shows as a chip when it is set.

### Two currencies (2b, 2d)
7. **The account amount is a button next to the account,** dashed while it is derived ("≈ 3,412.50 ₸ · rate of 1 Nov · tap to type"). Tapping it puts the cursor there for the bank's charge. *Why:* it shows the amount is editable and where it comes from.
8. **Once both amounts are typed, the rate and the gap show under them, with "Use the rate: 1.86 €"** to go back to the derived value (this is the derived-value reset button, labelled).

### Place (2b)
9. **When no place matched and nearby places exist, the Place field opens by itself** with the nearby chips (name + distance) and **"New place here"**, which creates a place from the position (on Save, as the doc says). *Why:* a new place is the moment the user should name it, so the next visit fills itself in.
10. **The position status shows in the Place row** ("No saved place here · position ±12 m"). While locating, the chip reads "Locating…". On the PC with no position, Place is just empty, with no message.

### New tags (2b)
11. **The "Create" option says what happens:** "Create “Lolita”, new merchant, saved with this transaction." *Why:* it makes clear Cancel creates nothing.

### Journey offer (2b)
12. **The join offer is a single line just above Save,** not at the top. *Why:* it must not push the amount down or move fields while the user types. Join / Not now as in the doc.

### Saving blocked (2b, 2c)
13. **When Save is disabled, a short reason shows right above it** ("Pick a category to save", "Parts must add up to 140.00 €"), and the field itself is marked too. *Why:* a disabled button alone doesn't say why.

### Split (2c)
14. **A gap between parts and total comes with one-tap fixes:** "Add 2.00 € to Office" (the part edited last) and "Add to <other part>". Save stays blocked until fixed, as in the doc. The same fixes appear in edit mode after a total changes. *Why:* blocking without a way out sends the user to mental arithmetic.
15. **All split warnings go in one box under the parts,** one line each.

### PC (2d, 2e)
16. **All fields stay open on the PC,** in tab order: Amount, currency, Account, account amount, Merchant, Category, Date, Time, Place, Journey, Tags, Note. *Why:* statement work is keyboard-only; chips would add a step per field.
17. **Keys:** Enter selects in an open picker and saves otherwise; Ctrl/⌘ + Enter saves from any field; Esc closes (asking first if changed); **N** in the list opens a new expense, and the Add button shows the key. *Why:* the doc's "Enter saves" clashes with Enter picking an autocomplete option.

### Edit mode and delete (2e)
18. **Title in edit mode: "Edit transfer", with the date and time under it.** The kind switch stays beside it.
19. **The delete question replaces the footer in place, and focus goes to Keep.** *Why:* Enter after Delete must not delete. The toast shows the seconds left and sits bottom left (on the phone, above the bottom navigation and clear of the floating button).

## Check when done

- 390 × 844 and 1280 × 800, light and dark. On the phone with the number pad open, 2a needs no scrolling.
- The till case: known place, amount, Save. Nothing else touched.
- Each frame's state can be reached: an unknown place abroad, a new merchant, an unbalanced split, a typed bank charge, edit with a different time zone, delete then Undo.
- Keyboard only on the PC, from N to Save, without the mouse.
