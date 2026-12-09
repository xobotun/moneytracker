# Tags: stories

Prefix: TAGS
Mined: 2026-12-09 at commit a5e2a9e, from the docs only; not yet checked against the app.
Sources: docs/plans/2026-10-26-category-vs-tag-decisions.md; docs/plans/2026-10-27-tags-page-design.md (with its "As built"); docs/plans/2026-10-28-icons-design.md (with "As built", steps 1 and 2); docs/plans/2026-10-26-tags-and-categories-plan.md; docs/plans/2026-10-27-tags-page-plan.md; docs/ideas/2026-10-28-tags-accounts-ideas.md (Pavel's decision paragraphs; the item bodies are proposals); TASKS.md Done "Tags and categories — data layer", "Tags page", "Icons", "Archive (ideas, must-haves 1 and 2)", "Places, journeys, renames and link dropdowns", "Follow-ups from the TASKS review (2026-10-28)", "Transaction dialog", and To Do "Budgets (next)", "Import", "Later (decided 2026-10-28, …)"; CLAUDE.md "Tags", "SQLite Conventions", "UI rules"; REQUIREMENTS.md "Categories", "Tags", "Time Periods"; docs/scenarios/2026-05-22-database-sync-scenarios.md "Tag repairs"; docs/plans/2026-11-10-budgets-design.md §4.2 and §7.2 and docs/plans/2026-11-10-budgets-decisions.md (the income flag, rewrite or keep history); docs/plans/2026-11-14-budgets-step1-plan.md Task 8, the tag history task and "Calls made" 28–33, 59, 75, 76; docs/plans/2026-11-14-budgets-step2-plan.md "Calls made" 56; docs/plans/2026-11-14-budgets-step1-pages-plan.md "Calls made" 23; docs/plans/2026-11-18-budgets-ux-fixes.md §1.5, §1.6 and docs/plans/2026-11-18-budgets-ux-fixes-plan.md Tasks F1, F2, "Calls made" 22, 56, 80; docs/plans/2026-11-01-transaction-dialog-design.md §6.8 (the On a journey switch); docs/plans/2026-11-28-import-design.md §6.6, §8; docs/plans/2026-11-28-import-engine-plan.md Task 3 and "Calls made" 24, 25; docs/plans/2026-11-28-import-page-plan.md P10.

The kinds are called here as the Tags page calls them: Categories, Merchants, Locations (a "place" in the dialogs), Journeys and Tags (plain #tags).

## TAGS-01 Find my tags on the Tags page
The user opens the Tags page to see the tags of one kind, nested as they were built, and to find one by any of its names.
Where: the Tags page (phone and PC)

- **TAGS-01.1** (screen) The page is `/tags`, with the nav item "Tags" after Accounts. It has one tab per kind, in this order: Categories, Merchants, Locations, Journeys, Tags. The open tab is kept in the address as `kind`, so a link or a reload keeps it; with no `kind` the Categories tab opens.
  Example: opening `/tags?kind=merchant` shows the Merchants tab; opening `/tags` shows Categories; switching to Journeys changes the address to `kind=journey`, and a reload stays on Journeys.
  Source: tags-page-design §2 (Route and nav, "my call").
- **TAGS-01.2** (screen) Each tab shows its kind's live tags as a tree: children indented under their parent, each parent with an expand and collapse button. Everything starts expanded, and a collapsed branch stays collapsed until the page is left. Siblings sort by name ignoring case, except on the Journeys tab (TAGS-12.5).
  Example: Food holds "groceries" and "Eating out": the tab lists Eating out first, then groceries, under Food. The user collapses Food and opens Accounts; coming back shows Food expanded again.
  Source: tags-page-design §2 (Tree).
- **TAGS-01.3** (screen) A tag's row shows its badge in its effective colour and icon, its name, and its other names in fainter, smaller text, plus an Add button (a child under this tag) and an Edit button, each named for its target.
  Example: the row "Food" has Add named "Add a category under Food" and Edit named "Edit Food"; Wildberries, with the other name WB, shows "WB" fainter beside its name.
  Source: tags-page-design §2 (A row); TASKS Done "Tags page".
- **TAGS-01.4** (screen) The row buttons show their labels "Add" and "Edit" beside the icons from `md` (768 px) up and the icons alone below it; the slim row's linked-tag chip shows from `md` too, as do other names and description.
  Example: at 700 px wide a row shows the icon alone on "Edit"; at 1280 px, the icon and the label "Edit"; at 390 px, the icon alone.
  Source: CLAUDE.md "UI rules" (One phone width); transactions-list-design §14 "One phone width" (Pavel: every `sm:` in the app became `md:`); overrides tags-page-design §2 (A row) and TASKS Done "Tags page", which say `sm`.
- **TAGS-01.5** (screen) A text box above the tree filters it: it matches a tag's name, its other names and its merged names, ignoring case, anywhere in the text; matching tags show with all their ancestors, expanded, and the rest are hidden. It matches letters as typed: accents are not folded.
  Example: filtering Merchants for "wb" shows Wildberries (other name WB); filtering Categories for "gro" shows Groceries under Food, with Food above it, and hides Transport. "cafe" does not find "Café".
  Source: tags-page-design §2 (Filter, "my call"); TASKS To Do "CRUD UI" (follow-ups: search folds case, not accents).
- **TAGS-01.6** (screen) Rows come slim or detailed, chosen per device with a selector beside the filter (not synced). A slim row stays on one line; a detailed row shows everything, wrapped: other names, description, a location's address or coordinates, its radius and whether it is matched automatically, a journey's dates (derived ones fainter).
  Example: on the PC the user picks Detailed: the location "Rewe Alexanderplatz" shows its address, "25 m" and "not matched automatically". On the phone, still Slim, the row is one line.
  Source: TASKS Done "Tags page" (Slim or detailed rows); tags-page-design §10 (2026-10-28).
- **TAGS-01.7** (screen) A merchant's row shows its default category, and a location's row its merchant, in a chip after the name; the other names and the description go on a second, fainter line.
  Example: the merchant Rewe, whose default category is Groceries, shows a chip "Groceries" after its name; the location "Rewe Alexanderplatz" shows a chip "Rewe".
  Source: tags-page-design §10 (2026-10-28); TASKS Done "Tags page" (Rows).
- **TAGS-01.8** (screen) A tab with no tag shows an icon, a sentence on what the kind is for, and an "Add your first …" button for the kind.
  Example: a fresh Merchants tab shows a short sentence about merchants being who was paid, and a button to add the first merchant.
  Source: tags-page-design §2 (Empty tab); the empty-tab wording is left to the builder (§9).
- **TAGS-01.9** (screen) When the tags cannot be loaded, the page shows an error message box in place of the tree.
  Example: the database read fails on opening the page: a message shows where the tree would be.
  Source: tags-page-design §2 (Errors); accounts.md ACCT-01.9 (the same on the Accounts page).
- **TAGS-01.10** (screen) A tag whose parent was deleted, or that sits in a parent loop a sync left, shows at the top level instead of disappearing.
  Example: Food is deleted on another device while Coffee still names it as its parent: after the sync, Coffee shows at the top level of its tab (SYNC repairs the rows themselves; TAGS-13.5).
  Source: TASKS Done "Tags page" (Parent loops and dead parents that sync leaves show at the top level).
- **TAGS-01.11** (screen) An address of the form `/tags?kind=category&open=<id>` opens that tag's edit dialog on the page, so a link from elsewhere (a budget's row marked "earnings, not counted") leads straight to the category.
  Example: the link of a budget's row for Salary opens the Tags page on Categories with Salary's dialog open, where the income switch can be fixed (TAGS-09.3).
  Source: budgets-step1-pages-plan "Calls made" 23; budgets-step1-pages-plan Task for a budget's page (the `open` parameter).

## TAGS-02 Add a tag
The user adds a category, a merchant, a place, a journey or a plain tag, at the top level or under another tag.
Where: the Tags page, the tag dialog (phone and PC)

- **TAGS-02.1** (screen) The page header has one "Add <kind>" button for the open tab, which opens the dialog ("New category", and so on) for a new top-level tag; a row's Add opens it for a child of that tag, with the parent filled in.
  Example: on Merchants, "Add merchant" opens "New merchant" with parent "None (top level)"; the Add on the row "Food" opens "New category" under Food.
  Source: tags-page-design §2 (Header), §3 (the dialog's title).
- **TAGS-02.2** (data) A name is required, trimmed, and at most 60 characters.
  Example: "  Rewe " is saved as "Rewe"; an empty name is refused; a name of 61 characters is refused.
  Source: tags-page-design §3 (Name, "my call, same as accounts").
- **TAGS-02.3** (data) A name must be free at its level: no other live tag of the same kind under the same parent may have it as its name or as another name, compared ignoring case. A refusal names the clash and, for an other-name clash, hints at "Merge into…" on that tag; nothing is saved. A location and a journey may share a name, since they are different kinds, and the same name under different parents is allowed.
  Example: Food › Groceries exists. Adding "groceries" under Food is refused naming Groceries; adding "Groceries" under Travel is saved; a journey "Berlin" next to a location "Berlin" is fine.
  Source: category-vs-tag-decisions §2.1 (Names); tags-page-design §3 (Other names), §4 (names compared ignoring case); CLAUDE.md "Tags" (the repositories decide, no unique index, so duplicates made offline on two devices survive: TAGS-13.1).
- **TAGS-02.4** (data) A new top-level tag starts with its own random preset colour and its kind's icon: a tag icon for categories, a shop for merchants, a map marker for locations, a globe for journeys, a hash for plain tags. A new child starts inheriting both from its parent.
  Example: "Add category" gives a new category "Pets" a preset colour of its own and the tag icon; the Add on "Pets" makes "Vet" show Pets' colour and icon, faint, as derived values.
  Source: category-vs-tag-decisions §2.1 (Colour and icon); tags-page-design §3 (Colour and icon); tags-and-categories-plan "Data model decisions (pinned)" (kind icons).
- **TAGS-02.5** (screen) The parent picker is a filterable list of the live, active tags of the same kind, each by its path ("Food › Groceries"), plus "None (top level)". It leaves out the tag itself and its descendants; a parent the tag already has that was archived or deleted since stays selectable, marked "(archived)" or "(deleted)", and nothing new can be placed under a deleted tag.
  Example: editing Groceries, the picker offers Food and Travel and None, but not Groceries or its own sub-categories; a tag whose parent was archived shows "Food (archived)".
  Source: tags-page-design §3 (Parent); TASKS Done "Archive" (a picker that already holds one shows "<name> (archived)").
- **TAGS-02.6** (screen) The dialog has, for every kind: name, parent, other names, description (optional, several lines), colour and icon. Beyond these a category has the income switch (TAGS-09), a merchant its default category and flags (TAGS-10), a location its address, position, radius, merchant and flag (TAGS-11), and a journey its dates and currency (TAGS-12).
  Example: opening "New journey" shows start and end date fields and a currency field and no address; "New merchant" shows a default category and no coordinates.
  Source: tags-page-design §3 (Per kind) and §10; TASKS Done "Tags page", "Places, journeys, renames and link dropdowns".
- **TAGS-02.7** (screen) Refusals show only after the first Save attempt: a missing name, a lone or out-of-range coordinate, an end date before the start. A refused Save scrolls to the first refused field, focuses and marks it, and repeats a one-line summary next to the footer buttons. A refusal from the repository (a name taken at that level, a parent loop) shows as the dialog's error message and nothing is saved.
  Example: the user clears the name and presses Save: the focus goes to Name, the field is marked and the reason is repeated beside Save; before that first press nothing was marked.
  Source: tags-page-design §3 (Validation); budgets-ux-fixes §1.5; budgets-ux-fixes-plan Task F1 ("Accepted by Pavel, 18 Nov").
- **TAGS-02.8** (screen) Escape, the close button or Cancel on a dialog with unsaved changes asks "Discard your changes?"; with nothing changed the dialog closes at once.
  Example: the user types "Pe" as a name and presses Escape: the question appears; confirming closes the dialog and creates nothing.
  Source: budgets-ux-fixes §1.6; budgets-ux-fixes-plan Task F1 ("Accepted by Pavel, 18 Nov").
- **TAGS-02.9** (data) Creating a tag writes the tag with its details in one all-or-nothing write; Cancel creates nothing.
  Example: a new location with an address, a position and a merchant is saved as one unit: if the name is refused, no details row is left behind.
  Source: tags-page-design §3 ("One save, one database transaction": "Creating takes the details too").
- **TAGS-02.10** (data) Plain #tags form a tree like every kind: one can sit under another, and an account that carries a nested tag keeps that very tag when the account is saved.
  Example: #mia is moved under #family; saving the account "Wallet", which carries #mia, leaves Wallet on the same #mia, and no second top-level #mia appears (ACCT-04.5).
  Source: tags-page-design §6a; category-vs-tag-decisions §2.1 (Hierarchy).

## TAGS-03 Rename or move a tag
The user fixes a name, or puts a tag under another parent, and expects every transaction that carries it to follow.
Where: the Tags page, the tag dialog (phone and PC)

- **TAGS-03.1** (data) A tag is referenced by its id, so renaming, moving, recolouring or changing its icon leaves every transaction, account and rule that carries it on the same tag.
  Example: "Rewe" is renamed "REWE Markt": the 40 transactions with Rewe now show "REWE Markt", and none lost the merchant.
  Source: category-vs-tag-decisions §2.1 (Ids: "so a tag can be renamed"); budgets-design §7.2 (renaming changes nothing).
- **TAGS-03.2** (data) Saving the dialog applies the tag's fields, its parent and its details in one all-or-nothing write, checking the names at the parent the tag ends up under. A refused save leaves the tag as it was, never moved but not renamed.
  Example: Coffee, under Food, is moved under Leisure and renamed "Tea", but Leisure already has a "Tea": the save is refused, and Coffee stays under Food with its old name.
  Source: tags-page-design §3 ("One save, one database transaction"), §1 (anti-goal: "a save that applies the rename but not the move"); TASKS Done "Tags page".
- **TAGS-03.3** (data) A tag cannot be moved under itself or one of its descendants; a refusal shows the path.
  Example: with Food › Groceries, moving Food under Groceries is refused, and the message reads "Food > Groceries > Food".
  Source: category-vs-tag-decisions §2.5 (Loops); tags-page-design §3 (Parent).
- **TAGS-03.4** (screen) Changing a tag's name offers "Keep “<old name>” as another name", ticked unless the change looks like a typo fix: a distance of at most 2 letter edits (a swap counts as one), ignoring case, with both names at least 3 characters long.
  Example: renaming Tinkoff to T-Bank leaves "Keep “Tinkoff” as another name" ticked; fixing "Kaufand" to "Kaufland" leaves it unticked.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Rename keeps the old name); ideas decisions on the nice-to-haves (Pavel, 2026-10-28: "4 — build").
- **TAGS-03.5** (data) Saving applies only the other-name changes the user made since the dialog opened, on the tag as it is by then: a name merged or synced in meanwhile survives, and a save that changed nothing writes nothing.
  Example: the dialog opens on Rewe; meanwhile a sync adds the other name "REWE MARKT GMBH"; the user edits the description only and saves: the synced name is still there.
  Source: TASKS Done "Follow-ups from the TASKS review (2026-10-28)"; CLAUDE.md "Tags" (`OtherNamesEdit`).
- **TAGS-03.6** (screen) A parent loop that arrives through sync is shown in the dialog with its path rather than crashing the save, as the repository still refuses it.
  Example: a sync brought in a loop while the dialog was open; Save is refused, naming the loop.
  Source: tags-page-design §3 (Parent: "a loop that a sync brought in meanwhile still comes back … `TagLoopError`, shown with its path").

## TAGS-04 Give a tag its own look
The user picks a colour and an icon for a tag, as a symbol, an emoji, a word like a logo, or a picture, so it is easy to spot.
Where: the tag dialog and the icon dialog (phone and PC); the same dialog serves accounts and account groups

- **TAGS-04.1** (calc) A tag that sets no colour or no icon shows its parent's, up the tree; at the top, the kind's icon and a default colour. Colour and icon inherit separately.
  Example: Food is red with the tag icon; Groceries sets nothing and shows red and the tag icon; Dairy under Groceries sets only the icon "cart" and shows the cart in red.
  Source: category-vs-tag-decisions §2.1 (Colour and icon); tags-page-design §3 (Colour and icon).
- **TAGS-04.2** (screen) In the dialog an inherited colour or icon is drawn as a derived value, with its source written under it ("from Food", or "default"); picking one makes it the tag's own, and a reset button beside an own value, always visible, brings inheritance back. A badge at the top of the dialog previews the effective look.
  Example: Groceries' dialog shows Food's red faint with "from Food"; picking green makes it Groceries' own, with a reset beside it; pressing reset returns to the faint red.
  Source: tags-page-design §3, §10 (the reset buttons always shown, phones have no hover); budgets-ux-fixes-plan "Calls made" 80 (each part its own source line and reset); overrides design §3's source-on-hover.
- **TAGS-04.3** (screen) The tag dialog renders its look through the one colour-and-icon picker used by the account and account-group dialogs, with Icon above Colour.
  Example: the tag dialog and the account dialog both show Icon first, then Colour.
  Source: budgets-ux-fixes-plan Task F2 and "Calls made" 22, 56 ("Accepted by Pavel, 18 Nov"); overrides the tag dialog's earlier Colour-then-Icon order in tags-page-design §3.
- **TAGS-04.4** (screen) The icon dialog opens from the "all icons" tile, full screen on a phone, with four tabs, Icons, Emoji, Text and Image, and opens on the tab of the current icon: an emoji on Emoji; a word on Text with its settings; another picture on Image; anything else on Icons. Picking or saving in a tab sets the icon and closes the dialog.
  Example: the tag already has the emoji 🛒: the dialog opens on Emoji; one made with the Text tab reopens on Text with its text, font and colours.
  Source: icons-design §5 and "As built (step 2)"; TASKS Done "Icons".
- **TAGS-04.5** (screen) The icon dialog is full screen below `md` (768 px) and a dialog in the middle of the page from `md` up.
  Example: at 700 px wide the dialog fills the screen; at 1000 px it sits in the middle.
  Source: CLAUDE.md "UI rules" (One phone width); transactions-list-design §14 "One phone width" (Pavel: every `sm:` became `md:`); overrides icons-design "As built (step 2)" (Dialog), which says below `sm`.
- **TAGS-04.6** (screen) While the icon dialog is open, Escape closes only it, and the tag, account and group dialogs behind it ignore Escape.
  Example: with the Emoji tab open in a tag dialog, Escape closes the icon dialog and leaves the tag dialog, with its typed changes, open.
  Source: icons-design "As built (step 2)" (Every open PrimeVue dialog hears Escape…).
- **TAGS-04.7** (data) An icon is a typed value: an icon from a pack, an emoji, or an image; an empty icon on a tag means inherited. An icon of a kind or from a pack this app does not know (written by a newer app) is kept as it is and drawn as the kind's default icon, never as an error; a picture that is still loading or missing draws the default too.
  Example: a category synced from a newer app carries an icon kind this build lacks: it shows the category's default tag icon, and saving the tag without touching the icon writes the stored value back unchanged.
  Source: icons-design §2, §3, "As built (step 1)" (Value, Default icon).
- **TAGS-04.8** (calc) The Text tab makes a word an image from its settings: up to 8 characters (6 read best), a system font (Sans, Serif, Mono or Condensed), bold or not, its own text and background colours; a new word starts on the owner's colour with a readable text colour, and a text colour that is the readable one follows a change of background. Two devices making the same word make the same picture.
  Example: "C&A" in Serif, bold, white on red typed on two devices gives one picture, not two; changing the background to yellow flips an automatic text colour to a dark one.
  Source: icons-design §2, "As built (step 2)" (Text tab, The word's SVG); overrides design §2's "about 6 characters".
- **TAGS-04.9** (data) A picture file is stored as follows: a raster picture is scaled down to fit 256 × 256, never enlarged, on a transparent background and stored as WebP (PNG in a browser that cannot write WebP); an SVG stays vector after being cleaned of scripts, event handlers, external references and embedded objects, and a file that is no SVG or no image is refused. A picture over 100 KB after cleaning or encoding shows a warning that every device syncs it, with "Use it anyway"; one over 1 MB is refused.
  Example: a 4000 × 3000 JPEG is stored as an image of at most 256 × 256 with its proportions; an SVG of 300 KB shows the warning and a button "Use it anyway"; a text file is refused with "This file is not an image."
  Source: icons-design §3, §5 and "As built (step 2)" (Image tab).
- **TAGS-04.10** (sync) The same picture added on two devices is one row, and a picture row never changes: a different picture is a new row.
  Example: the same logo is uploaded on the phone and on the laptop for two different stores: after the sync there is one stored picture, which both stores use.
  Source: icons-design §3 (a synced `images` table; the id comes from the content); TASKS Done "Icons".
- **TAGS-04.11** (data) [gap] An SVG uploaded in two different browsers may be cleaned into different text and so make two rows; the records name this as a limit and do not say whether it is accepted.
  Example: the same SVG file is added in Chrome and in Safari: two rows may result, and the records do not say whether that is fine.
  Source: icons-design "As built (step 2)" (Not done / limits).

## TAGS-05 Keep a tag's other names findable
The user gives a tag other names (WB for Wildberries), and expects an old or short name to keep finding it, until he removes it.
Where: the tag dialog, "Other names" (phone and PC)

- **TAGS-05.1** (data) A tag is shown by its main name everywhere; its other names (synonyms) find it when typing, and they match imported text. Other names are compared ignoring case.
  Example: Wildberries has the other name "WB": typing "wb" in a tag picker or in the Tags page's filter finds Wildberries, and a statement line text that equals "WB" matches it (the pickers are TXN's, the matching MATCH's).
  Source: category-vs-tag-decisions §2.5 (Synonyms); REQUIREMENTS "Tags".
- **TAGS-05.2** (screen) The dialog's "Other names" field is one chip list: typing a name and pressing Enter or comma adds a chip, the × on a chip removes it, and text left typed when the field loses focus or the dialog saves becomes a chip. It lists the tag's own other names and the names of the tags merged into it, also through a chain of merges; a hint names every listed name that came from a merge.
  Example: Everyday has the other name "Daily" and Lunch was merged into it: the chips are "Daily" and "Lunch", and the hint says "Lunch" came from merging.
  Source: tags-page-design §3 (Other names), §10 (the hint names every merged name, replacing the marked chips); TASKS Done "Places, journeys, renames and link dropdowns" (`ChipsInput`).
- **TAGS-05.3** (calc) The names shown as merged on a tag are the names and other names of the tags whose chain of merges ends at it, without its own name, its other names and its removed names, compared ignoring case.
  Example: Lunch (other name "Lunchtime") was merged into Everyday, and Everyday into Food: Food lists "Everyday", "Lunch" and "Lunchtime"; once "Lunchtime" is removed from Food, it lists the first two.
  Source: tags-page-design §4 (A tag's merged names).
- **TAGS-05.4** (data) Removing an other name stops it finding the tag. For a name that came from a merge the removal is stored on the live tag as a removed name, and the merged tag itself stays deleted; adding the name back makes it an other name again, and a name is never both. A merge carries a tag's removed names on to its target, except those the target has as a name or other name.
  Example: Lunch was merged into Everyday; the user removes "Lunch" from Everyday: typing "lunch" no longer finds Everyday. He types "Lunch" again: it finds Everyday again.
  Source: tags-page-design §4 (Removing a name, Lookup, Merging); category-vs-tag-decisions §2.5 (Merged names); CLAUDE.md "Tags" (`retired_names`).
- **TAGS-05.5** (sync) A removed merged name also stops finding the tag on the other devices after a sync; the merged tag's own row, which holds the old name, is never edited.
  Example: the phone removes "Lunch" from Everyday; after the sync, typing "lunch" on the laptop no longer finds Everyday.
  Source: tags-page-design §8 (Testing: a sync test that a retired name syncs and stops the lookup on the other device too), §4.
- **TAGS-05.6** (data) Typing, as another name, the name of a different tag at the same level is refused like any taken name, with a hint to use "Merge into…" on that tag; the merge never happens as a side effect of a save.
  Example: Wildberries is open; the user types "Ozon", which is another merchant's name at the top level: the save is refused with a hint to merge, and nothing is merged.
  Source: tags-page-design §3 (Other names, "my call"); category-vs-tag-decisions §2.5 (On the Tags page, making X a synonym of Y is done with X's "Merge into…").
- **TAGS-05.7** (data) [gap] Whether an import rule that matches a name blocks removing that name. Decisions §2.5 and the page design said nothing counts as a use until import rules exist, and that then a rule matching the name would block removal; import rules now exist, and no record says whether they block it.
  Example: an import rule matches the text "REWE MARKT" and Rewe has the other name "REWE MARKT"; the user removes that name: the records do not say whether the removal is refused.
  Source: category-vs-tag-decisions §2.5 (Merged names); tags-page-design §4 (What counts as a use, "my call"); CLAUDE.md "Tags" (an import rule's merchant and category are rewritten on a merge, but no word on names).

## TAGS-06 Merge two tags that are really one
The user finds the same merchant under two spellings, or a category he has split too finely, and folds one into the other, keeping every transaction.
Where: the tag dialog's "Merge into…" and the merge dialog (phone and PC)

- **TAGS-06.1** (screen) A merge starts only from the user: the tag dialog of an existing tag has "Merge into…", which opens a merge dialog for that tag (the source). The app never merges by itself, and offers no merge for duplicates (TAGS-13.1).
  Example: the user opens the dialog of the merchant "Lunch bar" and presses "Merge into…": the merge dialog opens for "Lunch bar".
  Source: category-vs-tag-decisions §2.5 (Merging, Duplicates); tags-page-design §5, §1 (anti-goal: a merge that happens without the user asking).
- **TAGS-06.2** (screen) The target is picked from a filterable list of the live, active tags of the same kind, each by its path, without the source and its descendants.
  Example: merging the category "Lunch" offers Food › Everyday and Food › Groceries, but not Lunch, its own sub-categories, any merchant, or an archived category.
  Source: tags-page-design §5 (Target); TASKS Done "Archive" (the merge target leaves archived tags out).
- **TAGS-06.3** (data) A merge into a tag of another kind, or into the source's own descendant, is refused; the second refusal shows the path.
  Example: merging Food into its sub-category Groceries is refused, with "Food > Groceries" shown as the path.
  Source: category-vs-tag-decisions §2.5 (Merging); tags-and-categories-plan Task A4 (kind mismatch, loop).
- **TAGS-06.4** (screen) Before anything changes, the dialog warns, naming the use count: the source will be deleted, its N uses move to the target (parts of one transaction in both are added together), its sub-tags move under the target, and its names become other names of the target; the target keeps its colour, icon and description. N counts live transactions and accounts.
  Example: "Lunch will be deleted. Its 12 uses move to Food › Everyday (parts of one transaction in both are added together), its sub-tags move under it, and its names become other names of it. Food › Everyday keeps its colour, icon and description."
  Source: tags-page-design §5 (Warning), §3; category-vs-tag-decisions §2.5.
- **TAGS-06.5** (data) After a merge every reference to the source points at the target: transactions' merchant, place, journey, #tags and category parts, accounts' tags, a place's merchant, a merchant's default category, children, import rules' merchant and category, and budgets' rules, a payday month's salary rule and a journey period's journey. The source is deleted and remembers the target; a history or rule that names none of the merged tags is left unwritten.
  Example: the category Supermarket is merged into Groceries: a transaction filed under Supermarket is now under Groceries and a budget rule on Supermarket now names Groceries; the plain tag #shop merged into #market moves the account that carried #shop onto #market.
  Source: CLAUDE.md "Tags"; tags-and-categories-plan Task A4 (References covered); budgets-design §12 (References from JSON, `tagReferences`).
- **TAGS-06.6** (calc) When one transaction has parts in both categories, the parts are added together, exactly, on both sides.
  Example: Everyday food 5.00 € and Groceries 3.00 € in one transaction become Groceries 8.00 € after Everyday food is merged into Groceries.
  Source: category-vs-tag-decisions §2.5 (Merging).
- **TAGS-06.7** (data) The source's name and other names become other names of the target, minus any the target already has; the removed names go with them (TAGS-05.4).
  Example: Lunch (other name "Lunchtime") is merged into Everyday (other name "Daily"): Everyday's other names are "Daily", "Lunch" and "Lunchtime".
  Source: category-vs-tag-decisions §2.5; tags-and-categories-plan Task A4 (merge); tags-page-design §4.
- **TAGS-06.8** (screen) For locations, merchants and journeys, once a target is picked the dialog lists each detail where both tags have different values (a place's address, position, radius, merchant and whether it is matched automatically; a merchant's default category, whether it is matched automatically and whether it is an online shop; a journey's dates and currency). For each, the user keeps the source's value, keeps the target's, or types another; "Merge" is enabled once every conflict has an answer. The two flags have two sides only, with no "another" choice; an empty value on one side is filled from the other without asking.
  Example: Rewe (source) has the address "Alexanderplatz 1" and Rewe Markt (target) has "Karl-Marx-Allee 5": the dialog asks which to keep; typing "Alexanderplatz 3" as a third value is allowed. A target with no address takes the source's without a question.
  Source: category-vs-tag-decisions §2.5 (details bullet); tags-page-design §5 (Detail conflicts), §10 (the merge dialog's "another" allows an empty value); TASKS Done "Tags page", "Places, journeys, renames and link dropdowns"; engine plan "Calls made" 24, 25.
- **TAGS-06.9** (data) A merge fills the target's empty link with the source's link to a tag that was deleted since, instead of refusing; the link then shows "(deleted)".
  Example: the merchant Rewe (source) still names the category Groceries, deleted since; the target has no default category: after the merge it names the deleted Groceries, and its dialog shows "Groceries (deleted)".
  Source: tags-page-design §5 (Fix first); TASKS Done "Tags page" (Merge dialog).
- **TAGS-06.10** (screen) If a sync changes the details meanwhile, the dialog reads the conflicts again instead of merging on stale answers.
  Example: the merge dialog is open on two places when a sync changes one address; pressing Merge shows the conflicts again, now with the new value.
  Source: tags-page-design §5 (A `MergeConflictError` … re-reads the conflicts).
- **TAGS-06.11** (screen) After a merge both dialogs close and the tree reloads; the source is gone from the tree and from the deleted list, and its names show on the target.
  Example: after merging Lunch into Everyday, the Categories tab has no Lunch, "Show deleted" does not list it, and Everyday shows "Lunch" among its other names.
  Source: tags-page-design §5 (After the merge), §2 (Merged tags are never listed).
- **TAGS-06.12** (data) A merge keeps the target's own income flag, as it keeps its colour and icon, so the incomes of a merged income category can land in a category that is not one. The call is made, and the record leaves it for Pavel.
  Example: Salary (income category) is merged into Misc (no flag): Salary's incomes now sit in Misc, which is not an income category, and a spending budget counts them as refunds.
  Source: budgets-step1-plan "Calls made" 75 ("found during the build", left for Pavel's call); TASKS To Do "Budgets (next)" (open calls from building step 1).
- **TAGS-06.13** (data) A merge cannot be undone: the page offers no Undo.
  Example: after merging Lunch into Everyday, there is no Undo button, and restoring Lunch from "Show deleted" is not offered either (merged tags are never listed).
  Source: ideas decisions (Pavel, 2026-10-28, group 3: "4 — later, narrowed to an Undo right after a merge"); ideas "Too cumbersome" 4; TASKS Done "Tags page" (merged tags cannot come back).

## TAGS-07 Delete a tag, and bring it back
The user removes a tag he no longer wants, knowing what it will do to the transactions that carry it, and can restore it.
Where: the tag dialog and the Tags page's "Show deleted" (phone and PC)

- **TAGS-07.1** (screen) Delete in the tag dialog asks inline for confirmation, naming the use count: "Used by N transactions and accounts. They keep it, hidden, and get it back if you restore it. Its sub-tags move up one level." A tag with no uses shows no count sentence.
  Example: Delete on a merchant used by 3 transactions and 1 account asks "Used by 4 transactions and accounts. …"; an unused tag asks without the count.
  Source: tags-page-design §6 (Deleting and restoring); category-vs-tag-decisions §2.5 (Deleting).
- **TAGS-07.2** (data) Deleting is a soft delete. A deleted tag is no longer shown on its transactions and is not suggested, but the transactions keep the reference, so restoring the tag brings it back everywhere.
  Example: the merchant Corner Café is deleted: its 12 transactions show no merchant; after Restore they show Corner Café again.
  Source: category-vs-tag-decisions §2.5 (Deleting).
- **TAGS-07.3** (data) The children of a deleted tag move up one level, to its parent or, with none, to the top level.
  Example: deleting Food › Everyday leaves its sub-category "Lunch" directly under Food; deleting a top-level Food leaves it at the top level.
  Source: category-vs-tag-decisions §2.5 (Deleting); TASKS Done "Tags and categories — data layer" (repairs lift children).
- **TAGS-07.4** (data) A category that a live transaction uses cannot be deleted; instead of the confirmation the dialog says "Every transaction needs a category, so a category in use can only be merged into another one", with a "Merge into…" button. A category no transaction uses can be deleted.
  Example: Delete on Groceries, which 40 transactions use, shows that sentence and a "Merge into…" button and deletes nothing; an empty category "Test" is deleted after the confirmation.
  Source: category-vs-tag-decisions §2.5 (Deleting); tags-page-design §6; tags-and-categories-plan Task A4 (`CategoryInUseError`).
- **TAGS-07.5** (screen) "Show deleted" on a tab lists the deleted, unmerged tags of that kind below the tree, flat, each with its name, "was under <parent>" when that parent still exists, and a Restore button. Merged tags are never listed.
  Example: Food › Everyday was deleted: the list shows "Everyday", "was under Food" and Restore.
  Source: tags-page-design §2 (Deleted tags, "my call").
- **TAGS-07.6** (data) Restore returns the tag under its old parent when that parent is live, else at the top level.
  Example: Everyday is restored: it returns under Food; had Food been deleted too, it returns at the top level.
  Source: tags-page-design §6.
- **TAGS-07.7** (data) [gap] What the user sees when one device deletes a merchant, place or journey while another, offline, puts it on new transactions is not recorded as a rule: only categories are restored by the sync (TAGS-13.4). Pavel declined the repair for accounts; the ideas note says "decide whether 'hidden on the transaction' is acceptable there", and no record decides it.
  Example: the laptop deletes the merchant "Corner Café"; the phone, offline, saves two transactions with it; after both sync, the records do not say whether the merchant stays hidden on them or comes back.
  Source: ideas must-have 3 ("The same gap exists for a merchant, location or journey"), decisions on the must-haves (Pavel, 2026-10-28: "3 — no"); category-vs-tag-decisions §2.5.

## TAGS-08 Put away a tag I no longer use
The user archives a closed shop, a finished journey or an old category so it stops cluttering pickers, without losing its history.
Where: the tag dialog and the Tags page's "Show archived" (phone and PC)

- **TAGS-08.1** (screen) The tag dialog has Archive in the footer, or Unarchive for an archived tag; it acts at once, with no confirmation, and closes the dialog. An archived tag's dialog says "Archived on <date>: no longer offered in pickers."
  Example: Archive on the merchant "Corner Café" closes the dialog; reopening it shows "Archived on 9 Dec 2026: no longer offered in pickers." and an Unarchive button.
  Source: TASKS Done "Archive (ideas, must-haves 1 and 2)"; ideas decisions on the must-haves (Pavel, 2026-10-28: "1 and 2 — build, both named 'Archive'").
- **TAGS-08.2** (data) An archived tag stays on its transactions and accounts, in reports, and found by its name (typing its exact name reuses it); its names stay taken, and it can still be a parent, a merge source or a merge target (a tag merged into stays archived).
  Example: the archived journey "Summer 2025" still shows on its 80 transactions; typing "Summer 2025" on an account's tag field finds that very tag.
  Source: TASKS Done "Archive" (A tag).
- **TAGS-08.3** (screen) An archived tag is not offered: the parent picker, the merchant and default-category pickers and the merge target leave it out, the map leaves it out, and a place is never matched by position (a closed shop). A picker that already holds one shows "<name> (archived)".
  Example: the default category picker no longer lists the archived "Baby food"; a merchant whose default category is Baby food shows "Baby food (archived)" there until changed.
  Source: TASKS Done "Archive" (A tag: Not offered).
- **TAGS-08.4** (screen) On the Tags page archived tags leave the tree, except as the faint, "Archived"-marked parent of active ones; "Show archived <kind> (N)" on each tab lists them all, faint and marked. The filter and the map follow it, and when nothing but archived tags is left the tab says "Every merchant is archived." (for merchants).
  Example: Travel (archived) holds the active Flights: the Categories tab shows a faint "Travel" marked "Archived" above Flights; "Show archived categories (1)" lists Travel.
  Source: TASKS Done "Archive" (Tags page).
- **TAGS-08.5** (data) Archiving or unarchiving acts on live tags only; repeating it changes nothing.
  Example: archiving an already archived tag on a second tab keeps its archive date as it was.
  Source: TASKS Done "Archive" (`archive` / `unarchive`).
- **TAGS-08.6** (sync) The archive syncs, and a transaction saved offline on another device with a category archived meanwhile keeps that category, with no conflict.
  Example: the laptop archives "Baby food"; the phone, offline, files a purchase under it; after both sync, the purchase is still in "Baby food", which stays archived.
  Source: TASKS Done "Archive" (a sync test of a transaction recorded offline with an archived category).
- **TAGS-08.7** (data) Looking a tag up by name prefers a main-name match to an other-name match, and then an active tag to an archived one; so an archived tag whose main name matches still beats an active tag that has the name only as an other name. The first half is ruled; the second half is a call the record leaves for Pavel.
  Example: the archived merchant "Edeka" and an active merchant with the other name "Edeka": typing "Edeka" on an account finds the archived Edeka. With two tags of the same main name, the active one wins.
  Source: tags-page-design §6a (my call); budgets-step1-plan "Calls made" 59 (the second half left for Pavel's call).

## TAGS-09 Mark a category as income
The user marks Salary as an income category, so that money coming in under it is earnings and never rolls a spending budget back like a refund ("income and refund are different things", Pavel, 2026-11-11).
Where: the category dialog (phone and PC); what budgets do with it is GAUGE's

- **TAGS-09.1** (data) A category carries an income flag: on, off, or empty. Empty means inherited from the parent, and a top-level category with it empty is not income. Only categories hold it: merchants, places, journeys and plain tags always keep it empty.
  Example: Earnings is marked on; Salary under it has it empty and so counts as income; Savings at the top level has it empty and is not income; a merchant can never be an income merchant.
  Source: budgets-design §4.2; CLAUDE.md "Tags" (`is_income`); budgets-step1-plan "Calls made" 28, 29.
- **TAGS-09.2** (calc) A category's effective flag is its own value when set, else its parent's effective value.
  Example: Earnings is on, Salary (empty) is on, Bonus under Salary (empty) is on, Refunds under Earnings is set off and so is not income.
  Source: budgets-design §4.2 ("Its sub-categories inherit it unless they set their own"); CLAUDE.md "Tags".
- **TAGS-09.3** (screen) A category's dialog has an "Income category" switch. While the flag is empty it shows the inherited value drawn as derived, with a note "Inherited from Earnings", or "Not inherited: a top-level category"; the label itself is not drawn as derived. Switching it makes the value the category's own, and a small reset gives inheritance back. No other kind shows the switch.
  Example: Salary's dialog shows the switch on and faint, "Inherited from Earnings"; the user switches it off: it is drawn as typed, with a reset; pressing reset returns to the faint on. A merchant's dialog has no such switch.
  Source: budgets-step1-plan Task 8 (Tag dialog); budgets-step1-pages-plan (the tag dialog's income switch: only the value looks derived).
- **TAGS-09.4** (data) A category created in the transaction dialog while entering an income starts as an income category, with the flag stored on it, not as a derived value; one created while entering an expense does not.
  Example: typing the new category "Bonus" on an income stores Bonus with the flag on; typing "Gadgets" on an expense stores it with the flag empty (the dialog's part is TXN's).
  Source: budgets-design §4.2 (my calls); budgets-step1-plan "Calls made" 30.
- **TAGS-09.5** (data) Deleting a parent category lifts its children to its own parent, and a child that inherited the income flag then inherits it from there, so it can stop being an income category. The call is made, and the record leaves it for Pavel.
  Example: Salary has the flag empty under Earnings (on); deleting Earnings puts Salary at the top level, where it is no longer income.
  Source: budgets-step1-plan "Calls made" 76 ("found during the build", left for Pavel's call); TASKS To Do "Budgets (next)" (open calls from building step 1).
- **TAGS-09.6** (sync) The flag syncs like the tag's other columns; a remote written before the flag existed still downloads.
  Example: the phone marks Earnings on; after the sync, the laptop's Earnings is on.
  Source: budgets-design §12 (the nullable `tags.is_income`, synced like the other tags columns).

## TAGS-10 Describe a merchant
The user says what a merchant usually is, and keeps an unreliable or online-only one out of automatic matching.
Where: the merchant dialog and the Merchants tab (phone and PC)

- **TAGS-10.1** (data) A merchant may name a default category (Rewe → Food › Groceries), picked from a filterable list of the live, active categories by path, or none. A link to a category that was deleted since stays selectable, shown as "Groceries (deleted)", so saving does not drop it; nothing new can be linked to a deleted tag.
  Example: Rewe's dialog offers Food › Groceries and Food › Eating out and "none"; if Groceries is deleted later, Rewe's dialog still shows "Groceries (deleted)" and saves it unchanged.
  Source: category-vs-tag-decisions §2.6 (Merchant); tags-page-design §3 (Per kind: the link to a tag deleted since).
- **TAGS-10.2** (screen) The Merchants tab has a "Category" dropdown beside the filter: Any, No default category, or each category (its sub-categories included). It combines with the text filter and starts again at "Any" on each tab visit.
  Example: choosing Food on the Merchants tab lists the merchants whose default category is Food or one of its sub-categories; typing "re" as well narrows that list to Rewe.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Link dropdowns).
- **TAGS-10.3** (data) A merchant is matched automatically by default. A checkbox in the dialog ("Match imported lines automatically") turns that off for a merchant whose name is too generic to trust; imported lines that name it are then not matched to it by themselves. The merge dialog asks which side's flag to keep.
  Example: the merchant "Shop" has the box unticked: a statement line "SHOP 24" is not matched to it by itself (MATCH decides how lines are matched).
  Source: category-vs-tag-decisions §2.6 (Kept out of automatic matching, decided 2026-10-28); TASKS Done "Tags page" (Automatic matching flags), To Do "Import".
- **TAGS-10.4** (screen) The merchant dialog has a checkbox "Online shop (no physical place)", off by default, under the automatic-matching one, with a hint that imported lines from it ignore the statement's city and never get a place. The merge dialog names the conflict "Online shop" and offers either side.
  Example: Amazon is ticked as an online shop; a statement line from Amazon is never given a place from the statement's city (MATCH).
  Source: import-page-plan P10 and its "Calls made" 3; import-design §6.6 (Pavel, 2026-11-29: "Please add a flag to merchants to be an 'online location', without a physical coordinates/location."); engine plan "Calls made" 25.
- **TAGS-10.5** (data) A merchant with no stored details reads as matched automatically and not online.
  Example: a merchant created in the transaction dialog and never edited behaves as automatic and not online.
  Source: engine plan "Calls made" 24 (sensible).

## TAGS-11 Describe a place
The user records where a shop is, how big the place is, and which merchant it belongs to, so a payment made there finds it.
Where: the location dialog and the Locations tab (phone and PC); finding the place at a payment is TXN's

- **TAGS-11.1** (data) A place sits in a geographic hierarchy (Germany › Berlin › Rewe Alexanderplatz); a store may link to its merchant. A place has a free-text address, optional coordinates and an optional merchant (a live, active merchant picked by path, or none); the country and the city are parent places.
  Example: "Rewe Alexanderplatz" under Berlin under Germany has the address "Alexanderplatz 1" and the merchant Rewe, which has many such stores.
  Source: category-vs-tag-decisions §2.6 (Location); tags-page-design §3 (Per kind: Location).
- **TAGS-11.2** (data) Coordinates are both or neither, and each must be in range; a lone coordinate, or one out of range, is refused after the first Save attempt.
  Example: latitude 52.52 and longitude 13.41 are saved; latitude 95.00 is refused; a latitude with no longitude is refused.
  Source: tags-page-design §3 (Location, Validation); tags-page-plan Task 6 (`validateDraft` refuses a lone or out-of-range coordinate).
- **TAGS-11.3** (screen) "Use my position" fills the coordinates from the device's position; a refusal by the device shows inline in the dialog. The filled coordinates count as typed.
  Example: the user presses "Use my position" and the two fields take the device's latitude and longitude; with permission refused, an error line appears under the button.
  Source: tags-page-design §3 (Location).
- **TAGS-11.4** (screen) The dialog has a map (OpenStreetMap, loaded only when shown) for picking the position: a click or a drag sets it, and the radius draws as a circle. It opens on the place itself, else on its nearest placed ancestor, else on the world.
  Example: a new place under Berlin opens the map on Berlin's position; a click on a street sets the coordinates there.
  Source: TASKS Done "Tags page" (Map picking in the location dialog); tags-page-design §10 (2026-10-28).
- **TAGS-11.5** (data) A place is a circle: its position and a radius in whole metres, 10 m unless set, so a big place matches from anywhere inside it. A merge asks about a differing radius.
  Example: a mall is saved with a radius of 120 m; a corner shop keeps the default 10 m.
  Source: category-vs-tag-decisions §2.6 (A location is a circle, decided 2026-10-28); TASKS Done "Tags page" (A location is a circle).
- **TAGS-11.6** (calc) Among the places near a position, those whose circle contains it come first, the smallest radius first (equal radii: the nearer centre), then the rest by distance to their edge; ties go by name, then id, as plain text.
  Example: standing at the till of Rewe Alexanderplatz (radius 25 m, inside Berlin's 9 km circle): Rewe comes first, Berlin second. Standing 5 m outside Rewe's circle but inside Berlin's: Berlin still comes first, as the only one containing the position, with Rewe next at 5 m.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (The most specific place wins); ideas decisions on the must-haves (Pavel, 2026-10-28: "5 — build: the smallest containing radius first, then the nearer centre").
- **TAGS-11.7** (data) A place that is not matched automatically (the dialog's checkbox, on by default) is never filled in by itself but is still offered among the nearby ones; an archived place is never matched by position.
  Example: a weekly market that moves is switched off: a payment near it does not take it by itself but lists it; a closed shop that was archived is not offered at all.
  Source: category-vs-tag-decisions §2.6 (Kept out of automatic matching); TASKS Done "Tags page", "Archive".
- **TAGS-11.8** (screen) The Locations tab has a "Merchant" dropdown beside the filter: Any, No merchant, or each merchant. It combines with the text filter, applies to the list and the map, and starts again at "Any" on each tab visit.
  Example: choosing Rewe on Locations lists the stores linked to Rewe, and the map shows only their circles.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Link dropdowns).
- **TAGS-11.9** (screen) [conflict] How a merchant finds its stores. Pavel decided "6 — build as part of the Locations filter (a merchant's name finds its stores)" (2026-10-28); TASKS Done says the Merchant dropdown was built "instead of matching a merchant's names as text". No record shows Pavel accepting the dropdown in place of the text match.
  Example: typing "Rewe" in the Locations filter: Pavel's decision has it listing every store linked to the merchant Rewe even if the store's own name lacks "Rewe"; the built filter matches only names, other names and merged names, and the dropdown does the merchant link.
  Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 6); TASKS Done "Places, journeys, renames and link dropdowns"; tags-page-design §2 (Filter).
- **TAGS-11.10** (screen) The Locations tab has a third view, Map, beside Slim and Detailed, kept per device. It shows every placed location the filter lets through as a circle of its radius in its colour (dashed when not matched automatically) with its icon at the centre; tapping an icon, or Enter on it, opens that place's dialog; a cluster zooms in on a tap, or, when no zoom could split it, lists its places to pick one. The places without a position are counted under the map. The map fits everything on first show and then keeps its view across edits and filtering.
  Example: with 300 places, the Map view shows circles and clustered icons; the line "3 locations have no position" sits under it; tapping Rewe's icon opens Rewe's dialog.
  Source: TASKS Done "Tags page" (Map view on the Locations tab); tags-page-design §10 (2026-10-28).

## TAGS-12 Describe a journey, and be on one
The user names a trip, sees its dates, continues to the next stage, and ends it, while the phone follows along.
Where: the journey dialog and the Journeys tab (phone and PC); picking a journey in the transaction dialog is TXN's

- **TAGS-12.1** (data) A journey is a trip or stay with a start and an end date; a holiday through several places uses the hierarchy (Summer 2026 › Lisbon, Summer 2026 › Porto), and a parent's dates cover its children. Journeys are the named time periods of REQUIREMENTS.
  Example: Summer 2026 has Lisbon (10–20 Jul) and Porto (21–30 Jul): its dates are 10–30 Jul.
  Source: category-vs-tag-decisions §2.7; REQUIREMENTS "Time Periods"; TASKS Done "Tags and categories — data layer".
- **TAGS-12.2** (calc) Each date is derived from the journey's own transactions and from the journeys under it until the user types it; a derived date is drawn fainter, with "from its transactions" on hover. A typed date has a reset that goes back to derived. With nothing to derive from, the field is empty.
  Example: Lisbon's first transaction is on 10 Jul and its last on 20 Jul: the dates read 10 Jul and 20 Jul, faint. The user types 9 Jul as the start (a flight that left the day before): it is drawn as typed and its reset brings back 10 Jul.
  Source: tags-page-design §3 (Journey), §10 (`derivedStart` / `derivedEnd`); category-vs-tag-decisions §2.7 (Dates).
- **TAGS-12.3** (screen) An end date before the start is refused after the first Save attempt.
  Example: start 20 Jul and end 10 Jul: Save is refused and the end field is marked.
  Source: tags-page-design §3 (Validation).
- **TAGS-12.4** (data) A journey has a currency, a free-form code stored in capitals and inherited down the tree like the look; the dialog shows an inherited one faint, with a reset, and detailed rows write it as "in GEL". A merge asks about a differing currency.
  Example: Summer 2026 has "gel" typed: it is stored as GEL, and Lisbon under it, with none, shows GEL faint.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Journey currency); ideas decisions (Pavel, 2026-10-28: "7 — reworked: … a journey currency").
- **TAGS-12.5** (screen) On the Journeys tab siblings sort by start date, newest first, with journeys that have no dates yet at the top; the other tabs sort by name.
  Example: Armenia 2024, Lisbon (Jul 2026) and a new journey with no dates: the tab lists the new one first, then Lisbon, then Armenia 2024.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Journey dates in one query); ideas decisions (Pavel, 2026-10-28: "8 — build"); overrides tags-page-design §2 (siblings by name).
- **TAGS-12.6** (calc) The current journey is the deepest live, active journey under way today; between equal ones, the later start, then the later end, then the name. It is shown at the top of the Journeys tab, beside "Continue journey" and "End journey".
  Example: Summer 2026 (1 Jul–31 Aug) holds Lisbon (10–20 Jul); on 15 Jul the current journey is Lisbon, and on 25 Jul it is Summer 2026.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Current journey).
- **TAGS-12.7** (calc) A journey whose start is typed and whose end is not stays current until an end is typed, and its last transaction no longer ends it; a typed end is the day it ended, and the journey is current only up to it; with derived dates only, it stays current through its last day.
  Example: Lisbon has the typed start 10 Jul and no typed end, with the last transaction on 15 Jul: on 20 Jul it is still current. After "End journey" types 20 Jul, it is current through 20 Jul. A journey with derived dates 10–15 Jul stops being current on 16 Jul.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Open journeys, "End journey"); overrides category-vs-tag-decisions §2.7 (dates derived from the first and last transaction).
- **TAGS-12.8** (data) "Continue journey" opens a new-journey dialog next to the current journey, starting today, with a note of what saving does. In one write, a top-level current journey first goes under a new parent named after its months, with its look and currency (the name gets " (2)" when taken); its end becomes today; and the new journey goes beside it.
  Example: Lisbon (started 12 Jul, top level) is current on 6 Oct; "Continue journey" with the name "Porto" puts Lisbon under a new parent "Jul–Oct 2026" (same look and currency), ends Lisbon on 6 Oct, and starts Porto under that parent on 6 Oct.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Current journey); ideas decisions (Pavel, 2026-10-28: "7 — … a 'current journey' on the Journeys tab and a 'Next journey' button (see TASKS; the button is 'Continue journey')").
- **TAGS-12.9** (data) "End journey" types today as the current journey's end, with no confirmation; the bar then moves on to the next journey under way, if any.
  Example: on 20 Jul the user presses "End journey" on Lisbon: its end date is 20 Jul as typed, and the bar shows Summer 2026 if that is still under way, else nothing.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Open journeys, "End journey").
- **TAGS-12.10** (screen) The current-journey bar has a switch "On this journey on this device": per device, on or off and nothing more. While it is on, the journey is whichever is under way today, so this device follows when another device continues to Porto. "Continue journey" turns it on on the device that pressed it, and the switch stays on, filling in nothing, when no journey is under way.
  Example: the phone has the switch on for Lisbon; the laptop presses "Continue journey" to Porto; after the sync the phone's new transactions get Porto (TXN fills the field).
  Source: transaction-dialog-design §6.8 (Pavel, 2026-11-01: "on or off, nothing more"), §6.8 (it lives on the Journeys tab); TASKS Done "Transaction dialog" (Per-device settings); overrides category-vs-tag-decisions §2.7 (the switch offers to start or join a journey, and the user turns it off by hand).
- **TAGS-12.11** (sync) The switch is not synced: each device keeps its own, so turning it on on the phone leaves the laptop's as it was.
  Example: the phone turns the switch on; after the sync the laptop's switch is still off.
  Source: category-vs-tag-decisions §2.7 ("per device, not synced"); transaction-dialog-design §6.8 (decided 2026-10-26).

## TAGS-13 See my tags the same on every device after a sync
The user and his wife edit tags offline on two phones; after the sync each tag is one sensible tag again, and nothing a transaction points at is lost. How the rows are merged is SYNC's; this is what the user sees of a tag afterwards.
Where: the Tags page after a sync (phone and PC)

- **TAGS-13.1** (sync) Tags made offline on two devices with the same kind, parent and name both survive the sync; the Tags page marks each with a "Duplicate" chip and a warning outline, and above the tree explains, "Some tags share a name with another one at the same level, usually because they were created on two devices. Merge them by hand: Edit → Merge into…". The app never merges them itself.
  Example: both phones create the merchant "Rewe" at the top level; after the sync, two "Rewe" rows show the chip and the note; the user opens one and merges it into the other (TAGS-06).
  Source: category-vs-tag-decisions §2.5 (Duplicates); tags-page-design §2 (Duplicates); CLAUDE.md "Tags" (no unique index on names).
- **TAGS-13.2** (sync) A tag merged on one device is merged on all: after the sync, the other device's transactions, accounts, details, children and the budgets' and named periods' histories that still named the merged tag name its target instead, and none of those rows gets a new timestamp.
  Example: the phone merges Lunch into Everyday; the laptop, offline, filed a purchase under Lunch; after the sync the purchase is under Everyday.
  Source: database-sync-scenarios "Tag repairs" 2; category-vs-tag-decisions §2.5 (X is soft-deleted and remembers Y).
- **TAGS-13.3** (sync) When two devices merge two tags into each other, the later merge is undone, one tag stays, and the sync result reports it.
  Example: the phone merges X into Y and the laptop merges Y into X; after the sync one of them is live again, whichever side was merged later, and one conflict is reported as undone.
  Source: database-sync-scenarios "Tag repairs" 1.
- **TAGS-13.4** (sync) A category that a live transaction uses and that another device deleted comes back after the sync, and the sync result reports it. Every transaction keeps a live category.
  Example: the laptop deletes the unused-looking category "Misc"; the phone, offline, files a purchase under it; after the sync "Misc" is live again.
  Source: database-sync-scenarios "Tag repairs" 3; category-vs-tag-decisions §2.2, §2.5; tags-and-categories-plan Task F1 (item 1).
- **TAGS-13.5** (sync) The children of a tag deleted or merged on another device are lifted to its nearest live ancestor, or to the top level.
  Example: the laptop deletes Food while the phone adds the sub-category "Snacks" under it; after the sync Snacks is at the top level.
  Source: database-sync-scenarios "Tag repairs" 4.
- **TAGS-13.6** (sync) When two devices move tags so that they sit under each other, the later user move is undone, the tag goes back under its other parent (or to the top level), and the sync result says so.
  Example: the phone moves Groceries under Food while the laptop, offline, moves Food under Groceries; the later move is undone and the sync result reports it.
  Source: database-sync-scenarios "Tag repairs" 5; category-vs-tag-decisions §2.5 (Loops).
- **TAGS-13.7** (sync) A name merged along a chain of merges, even on different devices, still finds the tag at the end of the chain, unless the user has removed it from that tag (TAGS-05.5).
  Example: X is merged into Y on the phone, and Y into Z on the laptop; after the sync, typing "X" finds Z.
  Source: tags-and-categories-plan Task F1 (item 5, ruled); tags-page-design §4 (Lookup).

## TAGS-14 Change tags without rewriting my budgets' past
The user merges, moves or deletes tags, and a budget that names them must not silently change what it counted last October ("I'd prefer that tag renames and merges wouldn't affect the historical budgets", Pavel, 2026-11-14).
Where: the Tags page (phone and PC); the counts themselves are GAUGE's

- **TAGS-14.1** (screen) Before a merge, a move under another parent, or deleting a parent that has sub-tags, the Tags page works out which budgets' past periods would change and by how much, and shows it first ("Food: October 612 → 655 €, and 4 earlier periods"). When no budget's past would change, the edit goes ahead without asking, and a rename never asks.
  Example: moving Coffee from Food to Leisure changes Food's and Leisure's past: the dialog lists both. Moving a tag no rule reaches saves at once. Renaming Food to Meals asks nothing.
  Source: budgets-design §7.2; budgets-decisions (Pavel, 2026-11-14, question 4); TASKS To Do "Budgets (next)" (Tag edits that would change budgets' past).
- **TAGS-14.2** (screen) The question offers two ways: "Rewrite history", done as asked and enabled only once the user has typed exactly "rewrite history", and "Keep history".
  Example: with the field empty or holding "rewrite", "Rewrite history" stays disabled; typing "rewrite history" enables it; "Keep history" is always available.
  Source: budgets-design §7.2 (Pavel, 2026-11-14: "add an option to enter 'rewrite history', or to archive the old one, and create a copy of the tag"); budgets-step1-plan (the tag history task: TagHistoryDialog).
- **TAGS-14.3** (data) Keeping history works so: for a move, the old tag is archived and a copy (its name, other names, look, income flag and details) is made under the new parent, with the sub-tags staying under the archived one; for a merge, the source is archived instead of merged; for deleting a parent, the parent is archived instead. The archived tag's description gets a note appended after any text it had, saying what happened. Budget rules that named the old tag get a new version, from the current period on, naming the copy or the merge target as well, and so does a named period's salary search.
  Example: Coffee moves from Food to Leisure with "Keep history": the old Coffee stays under Food, archived, with its description ending "Replaced by Coffee under Leisure on 14 Nov 2026"; a new Coffee sits under Leisure; Food's past is unchanged and a budget on Coffee counts both from this period on.
  Source: budgets-design §7.2; budgets-step1-plan (tag history task, "Keep history"), "Calls made" 33.
- **TAGS-14.4** (sync) A merge that arrives by sync was confirmed on the other device, so this device recomputes its budgets without asking.
  Example: the laptop merges Supermarket into Groceries and confirms; the phone, after the sync, shows the new numbers and asks nothing.
  Source: budgets-design §7.2 (last paragraph).
- **TAGS-14.5** (sync) [gap] "Keep history" can end up half-applied across devices: one device's widened budget rule can lose, as a whole row, to another device's later save of the same budget, while the copy and the archived old tag survive; transactions tagged with the copy then stop counting in that budget, and no repair restores the rule. The record found this while building and left it for Pavel's call.
  Example: the phone keeps history for Coffee (the Coffee budget's rule now names both Coffees); the laptop, offline, edits the same budget's limit later; after the sync the rule names only the old Coffee, and purchases tagged with the new Coffee are not counted by it.
  Source: budgets-step2-plan "Calls made" 56 ("found during the build", left for Pavel's call); TASKS To Do "Budgets (next)" (Phase 1, open calls from building step 2).

## Decided, not built yet

- Undo of a merge, offered right after it while the user has not left the page or touched either tag; a sync in between turns it off. Source: TASKS To Do "Later (decided 2026-10-28, …)"; ideas decisions (Pavel, 2026-10-28, group 3: "4 — later, narrowed to an Undo right after a merge").
- Probable duplicates, not only exact ones: names equal after folding case, accents and punctuation at any level, nearby places with similar names. Source: ideas decisions (Pavel, 2026-10-28, must-have 6: "later, after real data"); TASKS To Do "Later".
- Forgiving search: ignoring accents and punctuation, and matching addresses and descriptions. Source: ideas decisions on the must-haves (Pavel, 2026-10-28: "9 — later"); TASKS To Do "Later".
- A count and a "last used" date per tag; beware false positives (a trip two years ago with another planned does not make its merchants obsolete). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 1: "later"); TASKS To Do "Later".
- From a tag's row, show its transactions in the Transactions list's own filtering UI. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 2); TASKS To Do "CRUD UI".
- Select several tags: merge, move or archive at once (low priority). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 3: "later, low priority"); TASKS To Do "Later".
- Search for a place or an address on the location map (OpenStreetMap Nominatim or Photon; online only). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 5: "belongs to the add/edit transaction UI"); TASKS To Do "CRUD UI".
- A merchant's stores listed in the merchant dialog, with "Add a store" and "Show on the map". Source: ideas nice-to-have 6 (proposal), of which Pavel decided only the Locations filter part (see TAGS-11.9).
- A default category from the place and from history ("usually Clothing"). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 7: "later, after real data"); TASKS To Do "Later".
- Small Tags page comforts: "Add 'Kaufland'" from a filter with no match, collapsed branches kept per device, Collapse all and Expand all, the unplaced places as a link, a wrong-keyboard-layout search. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 15: "later"); TASKS To Do "Later".
- Starter categories, the same on every device (a migration with deterministic ids), once Pavel and his wife agree the list. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 14); TASKS To Do "Later"; budgets-design §4.2 (the starter set ships with Salary marked as income).
- Location shapes instead of circles (an airport, a mall); not soon. Source: ideas decisions (Pavel, 2026-10-28, group 3: "6 — To Do, not soon: the editing UI is the hard part"); TASKS To Do "Later".
- Reports for a journey that include only the transactions tagged with it (Netflix renewing at home during the trip is not trip spending); the journey's dates also serve the timeline and suggestions during import. Source: category-vs-tag-decisions §2.7 (Reports); TASKS To Do "Aggregation & reporting".
- Fractional category splits, recurring transactions and a "for whom" field (people are plain tags until then). Source: category-vs-tag-decisions §4; TASKS To Do "Domain model gaps".
- An Undo after discarding a dialog's changes, app-wide, the tag dialog included. Source: budgets-ux-fixes §1.6; TASKS To Do "Budgets (next)", "UX review fixes (18 Nov)" ("Later").
- Disabling every control that writes while a sync runs: edits made during a sync are not frozen yet. Source: tags-page-design §7; TASKS To Do "External sync" ("Freeze edits while a sync runs", not a priority yet).

## Declined or undecided

- A currency and a time zone per location, inherited down the tree: reworked by Pavel to "no currency or zone per location (the zone comes from the phone); instead a journey currency" (built as TAGS-12.4); the zone side is TZ's. Source: ideas decisions on the must-haves (Pavel, 2026-10-28: "7 — reworked").
- Marking a category as for spending, income, transfers or any, with the pickers ordering by it: declined by Pavel ("10, 11, 12 — no"); the income flag of TAGS-09 is a different, built thing. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 12: "no").
- Suggesting a journey when far from home, and automatic new journeys: declined ("13 — no automatic new journeys"); offering to join an ongoing one, once, was decided and belongs to TXN. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 13).
- Merchant logos fetched from the web: "not a priority: picking the right logo needs complex rules, a picker UI or an LLM search, and small shops are hard to find online"; logos are uploads (TAGS-04). Source: ideas decisions (Pavel, 2026-10-28, group 3: "7").
- A repair that restores an account, merchant, place or journey deleted on one device while another, offline, used it: declined for accounts ("3 — no: a rare case people settle among themselves"); for the tag kinds other than categories no record decides (see TAGS-07.7, a [gap]). Source: ideas decisions on the must-haves (Pavel, 2026-10-28: "3 — no"); ideas must-have 3.
- A merge keeping the target's own income flag, and a lifted child losing an inherited flag: calls made while building and left for Pavel's call, standing as made (TAGS-06.12, TAGS-09.5). Source: budgets-step1-plan "Calls made" 75, 76; TASKS To Do "Budgets (next)".
- An archived tag's main name beating an active tag's other name in a lookup by name: the second half of a call, left for Pavel's call, standing as made (TAGS-08.7). Source: budgets-step1-plan "Calls made" 59.
- Whether the same SVG uploaded in two different browsers may make two rows: named as a limit, no decision (TAGS-04.11). Source: icons-design "As built (step 2)" (Not done / limits).
- A true offline run of the Emoji tab was not shown by a browser: the offline behaviour is shown by the precache list. Source: icons-design "As built (step 2)" (Not done / limits).
- Whether an import rule that matches a name blocks removing that name: named as depending on import rules, now built, with no decision (TAGS-05.7). Source: tags-page-design §4 (What counts as a use).

## Gaps and conflicts

- TAGS-04.11 [gap] Whether two browsers cleaning the same SVG into two rows is accepted.
- TAGS-05.7 [gap] Whether an import rule matching an other name blocks removing it.
- TAGS-07.7 [gap] What the user sees of a merchant, place or journey deleted on one device and used offline on another.
- TAGS-11.9 [conflict] A merchant's name finding its stores (Pavel, 2026-10-28) against the Merchant dropdown that was built instead (TASKS "Link dropdowns").
- TAGS-14.5 [gap] "Keep history" half-applied across devices.

## Boundary notes

- Picking tags in the transaction dialog (the pickers, "(archived)" and "(deleted)" on a held tag, new tags typed by name, the once-only offer to join a journey, the journey and its currency filled in while the switch is on, the place filled from the position and the nearby chips, a new place or merchant created in the dialog) is TXN's. TAGS holds the Tags page, the dialogs, and what a tag is; TAGS-11.6 (how places rank near a position) and TAGS-12.10 (the switch on the Journeys tab) state the Tags side and could also sit in TXN.
- Decisions §2.6 says the nearest place within about 150 m is filled in; TASKS Done "Transaction dialog" says the place is taken only from inside its own circle, with the nearby ones as chips. Which distance the nearby chips reach is TXN's to state; TAGS keeps only the circle and the ranking (TAGS-11.5, TAGS-11.6).
- The income flag's use by budgets (earnings against refunds, the "earnings, not counted" label and its link) is GAUGE's; TAGS-09 holds the flag, its inheritance and its dialog, and TAGS-01.11 the link target.
- Rewrite or keep history: the question and its two ways are asked on the Tags page (TAGS-14), but how the budgets' past counts change, and the widened rules, are BUDGET's and GAUGE's. The half-applied case (TAGS-14.5) is a sync question too (SYNC).
- Tag repairs after a sync (TAGS-13) state what the user sees of a tag; the merge algorithm, the base hashes and the convergence of devices are SYNC's.
- The zone a place gives a moment, and the import's use of a place or an online merchant (TAGS-10.3, TAGS-10.4), are TZ's and MATCH's; TAGS holds the flag.
- The icon dialog and the colour-and-icon picker serve accounts and account groups as well; ACCT refers to them (ACCT-03.1), and TAGS-04 is where they are described.
- Account tags (the chips field, reuse of a typed name, nested tags kept on save) are ACCT's (ACCT-03.5, ACCT-03.6, ACCT-04.5); TAGS-02.10 and TAGS-08.7 state the tag side of the same facts.
- The Transactions list's Filter panel (one multi-select per tag kind, archived tags marked, chips) is TXLIST's.
- Whether the Tags page's "Show deleted" and the deleted tags' references (TAGS-07.2) should also be listed under SYNC's repairs for categories in use is open between the two areas.
- README: the areas table has no row naming journeys' current-journey bar or the icon picker; both are written here because the Tags page hosts them.
