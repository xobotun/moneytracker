# Tags: stories

Prefix: TAGS
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/tags.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-10-26-category-vs-tag-decisions.md; docs/plans/2026-10-27-tags-page-design.md (with its "As built"); docs/plans/2026-10-28-icons-design.md (with "As built", steps 1 and 2); docs/plans/2026-10-26-tags-and-categories-plan.md; docs/plans/2026-10-27-tags-page-plan.md; docs/ideas/2026-10-28-tags-accounts-ideas.md (Pavel's decision paragraphs; the item bodies are proposals); TASKS.md Done "Tags and categories — data layer", "Tags page", "Icons", "Archive (ideas, must-haves 1 and 2)", "Places, journeys, renames and link dropdowns", "Follow-ups from the TASKS review (2026-10-28)", "Transaction dialog", and To Do "Budgets (next)", "Import", "Later (decided 2026-10-28, …)"; CLAUDE.md "Tags", "SQLite Conventions", "UI rules"; REQUIREMENTS.md "Categories", "Tags", "Time Periods"; docs/scenarios/2026-05-22-database-sync-scenarios.md "Tag repairs"; docs/plans/2026-11-10-budgets-design.md §4.2 and §7.2 and docs/plans/2026-11-10-budgets-decisions.md (the income flag, rewrite or keep history); docs/plans/2026-11-14-budgets-step1-plan.md Task 8, the tag history task and "Calls made" 28–33, 59, 75, 76; docs/plans/2026-11-14-budgets-step2-plan.md "Calls made" 56; docs/plans/2026-11-14-budgets-step1-pages-plan.md "Calls made" 23; docs/plans/2026-11-18-budgets-ux-fixes.md §1.5, §1.6 and docs/plans/2026-11-18-budgets-ux-fixes-plan.md Tasks F1, F2, "Calls made" 22, 56, 80; docs/plans/2026-11-01-transaction-dialog-design.md §6.8 (the On a journey switch); docs/plans/2026-11-28-import-design.md §6.6, §8; docs/plans/2026-11-28-import-engine-plan.md Task 3 and "Calls made" 24, 25; docs/plans/2026-11-28-import-page-plan.md P10.

The kinds are called here as the Tags page calls them: Categories, Merchants, Locations (a "place" in the dialogs), Journeys and Tags (plain #tags).

## TAGS-01 Find my tags on the Tags page
The user opens the Tags page to see the tags of one kind, nested as they were built, and to find one by any of its names.
Where: the Tags page (phone and PC)

- **TAGS-01.1** (screen) The page is `/tags`, with the nav item "Tags" after Accounts. It has one tab per kind, in this order: Categories, Merchants, Locations, Journeys, Tags. The open tab is kept in the address as `kind`, so a link or a reload keeps it; with no `kind` the Categories tab opens.
  Example: opening `/tags?kind=merchant` shows the Merchants tab; opening `/tags` shows Categories; switching to Journeys changes the address to `kind=journey`, and a reload stays on Journeys.
  Source: tags-page-design §2 (Route and nav, "my call").
- **TAGS-01.2** (screen) [retired 2026-12-15: replaced by TAGS-01.13; MTKR-294 keeps a collapsed branch per device] Each tab shows its kind's live tags as a tree: children indented under their parent, each parent with an expand and collapse button. Everything starts expanded, and a collapsed branch stays collapsed until the page is left. Siblings sort by name ignoring case, except on the Journeys tab (TAGS-12.5).
  Example: Food holds "groceries" and "Eating out": the tab lists Eating out first, then groceries, under Food. The user collapses Food and opens Accounts; coming back shows Food expanded again.
  Source: tags-page-design §2 (Tree).
- **TAGS-01.3** (screen) A tag's row shows its badge in its effective colour and icon, its name, and its other names in fainter, smaller text, plus an Add button (a child under this tag) and an Edit button, each named for its target.
  Example: the row "Food" has Add named "Add a category under Food" and Edit named "Edit Food"; Wildberries, with the other name WB, shows "WB" fainter beside its name.
  Source: tags-page-design §2 (A row); TASKS Done "Tags page".
- **TAGS-01.4** (screen) The row buttons show their labels "Add" and "Edit" beside the icons from `md` (768 px) up and the icons alone below it; the slim row's linked-tag chip shows from `md` too, as do other names and description.
  Example: at 700 px wide a row shows the icon alone on "Edit"; at 1280 px, the icon and the label "Edit"; at 390 px, the icon alone.
  Source: CLAUDE.md "UI rules" (One phone width); transactions-list-design §14 "One phone width" (Pavel: every `sm:` in the app became `md:`); overrides tags-page-design §2 (A row) and TASKS Done "Tags page", which say `sm`.
- **TAGS-01.5** (screen) [retired 2026-12-12: replaced by TAGS-01.12; MTKR-100 made the match forgiving] A text box above the tree filters it: it matches a tag's name, its other names and its merged names, ignoring case, anywhere in the text; matching tags show with all their ancestors, expanded, and the rest are hidden. It matches letters as typed: accents are not folded.
  Example: filtering Merchants for "wb" shows Wildberries (other name WB); filtering Categories for "gro" shows Groceries under Food, with Food above it, and hides Transport. "cafe" does not find "Café".
  Source: tags-page-design §2 (Filter, "my call"); TASKS To Do "CRUD UI" (follow-ups: search folds case, not accents).
- **TAGS-01.12** (screen) The Tags page's text box and the tag pickers match a tag's names ignoring case, accents and punctuation (spaces count as punctuation): the typed text and each name are folded alike, and a name matches when it contains the text. Text made only of punctuation matches names that contain it as typed. Everything else of TAGS-01.5 holds. Two names are still the same tag only by case (a name's identity does not fold accents or punctuation).
  Example: filtering Merchants for "ca" shows "C&A", and "c&a" shows "CA"; "cafe" finds "Café"; "rewe markt" finds "Rewe-Markt".
  Source: MTKR-100 (ideas nice-to-have 9, "ignore accents and punctuation").
- **TAGS-01.13** (screen) Each tab shows its kind's live tags as a tree: children indented under their parent, each parent with an expand and collapse button, "Collapse Food" / "Expand Food". Everything starts expanded. A branch folded by the user stays folded on this device, across leaving the page and reloads, and is not synced; while the filter box has text, every branch shows open so each match is seen. Siblings sort by name ignoring case, except on the Journeys tab (TAGS-12.5).
  Example: Food holds "groceries" and "Eating out": the tab lists Eating out first, then groceries, under Food. The user collapses Food and opens Accounts; coming back, even after a reload, shows Food still collapsed.
  Source: MTKR-294 (Pavel on MTKR-285, 2026-12-13: "Please also make other groupings (tags and budgets, I suppose?) collapsible too."); Claude's call: remembered per device like the Accounts page's folds (ACCT-05.9).
- **TAGS-01.6** (screen) Rows come slim or detailed, chosen per device with a selector beside the filter (not synced). A slim row stays on one line; a detailed row shows everything, wrapped: other names, description, a location's address or coordinates, its radius and whether it is matched automatically, a journey's dates (derived ones fainter).
  Example: on the PC the user picks Detailed: the location "Rewe Alexanderplatz" shows its address, "25 m" and "not matched automatically". On the phone, still Slim, the row is one line.
  Source: TASKS Done "Tags page" (Slim or detailed rows); tags-page-design §10 (2026-10-28).
- **TAGS-01.7** (screen) A merchant's row shows its default category, and a location's row its merchant, in a chip after the name; the other names and the description sit on the name's own line in a slim row, and on later lines in a detailed row.
  Example: the merchant Rewe, whose default category is Groceries, shows a chip "Groceries" after its name; the location "Rewe Alexanderplatz" shows a chip "Rewe".
  Source: tags-page-design §10 (2026-10-28); TASKS Done "Tags page" (Rows). app (2026-12-10): `src/components/tags/TagTreeRow.vue:62-117`; no "second, fainter line" in a slim row, which stays on one line as TAGS-01.6 says.
- **TAGS-01.8** (screen) A tab with no tag shows an icon, a sentence on what the kind is for, and an "Add your first …" button for the kind.
  Example: a fresh Merchants tab shows a short sentence about merchants being who was paid, and a button to add the first merchant.
  Source: tags-page-design §2 (Empty tab); the empty-tab wording is left to the builder (§9).
- **TAGS-01.9** (screen) When the tags cannot be loaded, the page shows an error message box in place of the tree.
  Example: the database read fails on opening the page: a message shows where the tree would be.
  Source: tags-page-design §2 (Errors); accounts.md ACCT-01.9 (the same on the Accounts page).
- **TAGS-01.10** (screen) A tag whose parent was deleted, or that sits in a parent loop a sync left, shows at the top level instead of disappearing.
  Example: Food is deleted on another device while Coffee still names it as its parent: after the sync, Coffee shows at the top level of its tab (SYNC repairs the rows themselves; SYNC-07.4).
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
- **TAGS-02.2** (data) A name is required and trimmed; the name field stops at 60 characters, so a longer name typed or pasted is cut to its first 60, and Save does not refuse a longer one.
  Example: "  Rewe " is saved as "Rewe"; an empty name is refused; a name pasted at 61 characters is cut to 60 in the field.
  Source: tags-page-design §3 (Name, "my call, same as accounts"). app (2026-12-10): `src/components/tags/TagEditDialog.vue:670` (`maxlength="60"`); no form or repository check refuses a longer name, which can still arrive by sync; the design says "at most 60 characters" and no refusal.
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
  Example: with Food › Groceries, moving Food under Groceries is refused, and the message shows the path "Food > Groceries".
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
Where: the tag dialog and the icon dialog (phone and PC); the same pickers serve accounts, account groups, budgets and budget groups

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
- **TAGS-04.10** (sync) [retired 2026-12-15: replaced by TAGS-04.15; a picture nothing uses can now be deleted, and adding it again brings its row back; MTKR-296] The same picture added on two devices is one row, and a picture row never changes: a different picture is a new row.
  Example: the same logo is uploaded on the phone and on the laptop for two different stores: after the sync there is one stored picture, which both stores use.
  Source: icons-design §3 (a synced `images` table; the id comes from the content); TASKS Done "Icons".
- **TAGS-04.11** (data) An icon's id comes from the cleaned SVG text, so a browser that cleans an SVG differently makes a second row.
  Example: The same SVG file added in Chrome and in Safari may make two rows.
  Source: icons-design "As built (step 2)" (Not done / limits). app (2026-12-10): `src/db/repositories/ImagesRepository.ts:40`; `src/icons/svgClean.ts:110`.
- **TAGS-04.12** (data) A colour or a picture is in use when a live tag, account, account group, budget or budget group has it as its own colour or icon, archived ones included; a deleted one (a merged tag included) does not count, nor an inherited or derived look. Colours are compared without case and only `#rrggbb` ones are offered; a picture whose row is missing (not synced yet) or deleted is not offered.
  Example: the merchant Revolut has the colour #7B2FF7 and an uploaded logo, the archived account Old card has #7b2ff7, and a tag merged into another had #123456: #7b2ff7 is in use twice, #123456 is not in use, and the logo once.
  Source: MTKR-286 (Pavel, 2026-12-13: "also show currently used colors across the app"; "show the currently used logo icons"; "Feel free to expand this logic to other parts of the codebase").
- **TAGS-04.13** (screen) Every colour picker (the look of a tag, an account, an account group, a budget or a budget group, and the Text tab's text and background colours) shows, after the preset swatches and before the custom colour, one swatch per colour in use that is not a preset, most used first, then by colour code, each titled with the colour and who uses it. Picking one makes it the colour; a colour in use is shown selected on its own swatch, not as the custom colour. The colours are read again each time a picker opens.
  Example: the account Revolut was given the custom colour #7b2ff7; the category Food's dialog then shows a #7b2ff7 swatch after the ten presets, titled "#7b2ff7, used by Revolut"; picking it makes Food #7b2ff7.
  Source: MTKR-286 ("like if I created a custom color for Revolut in accounts, I'd like to use it in every other color picker").
- **TAGS-04.14** (screen) The icon dialog's Image tab first shows the pictures in use, uploads and Text-tab words alike, most used first, then oldest first, each titled with who uses it, the current icon's picture shown selected. Picking one sets the icon and closes the dialog, and stores nothing new.
  Example: the merchant Revolut has an uploaded logo; in the account dialog, the Image tab of "All icons" shows that logo, titled "Used by Revolut"; picking it makes it the account's icon, and there is still one stored picture.
  Source: MTKR-286 ("The icon selector should also show the currently used logo icons, so I won't have to reupload Revolut logo every time").
- **TAGS-04.15** (sync) The same picture added on two devices is one row, and a picture's content never changes: a different picture is a new row. Adding a deleted picture again brings its row back, and the sync brings it back on the other devices.
  Example: the same logo is uploaded on the phone and on the laptop for two different stores: after the sync there is one stored picture, which both stores use. Later the logo, used by nothing, is deleted on the phone and synced; uploading it again on the laptop brings it back there and, after the next syncs, on the phone.
  Source: icons-design §3 (a synced `images` table; the id comes from the content); MTKR-296 ("`put` revives a tombstone").
- **TAGS-04.16** (screen) After the pictures in use, the Image tab lists the pictures not in use, uploads and words alike, oldest first: every stored picture that no live tag, account, account group, budget or budget group has as its icon (deleted ones do not count, archived ones do), except the icon being chosen, even one not saved yet. Picking one sets the icon and closes the dialog, storing nothing new. Each has a Delete button under it that deletes it at once, with no question; the dialog stays open and the lists are read again.
  Example: a logo uploaded for a store that was later deleted, and a word "C&A" no tag uses any more, show under "Pictures not in use"; pressing Delete under the logo removes it from the list and from the stored pictures, and the icon being chosen does not change.
  Source: MTKR-286 (Pavel, 2026-12-13: "If a logo is not used, it can be freely deleted."); MTKR-296 (what "unused" means; Pavel, 2026-12-15: "no prompts about image deletions on the user's side, please").
- **TAGS-04.17** (sync) A picture deleted on one device while another device gave it to a tag, an account, an account group, a budget or a budget group (or while a sync brought back such an owner that names it) is not deleted: after the syncs it is there on every device, whichever device syncs first, and no conflict is counted for it. A picture that nothing live uses stays deleted, and one deleted on two devices counts no conflict either.
  Example: the phone deletes the unused Revolut logo while the laptop, offline, makes it the icon of the account Revolut card; after both sync, the account shows the logo on both devices and the sync summary counts no conflict.
  Source: MTKR-296 (Pavel, 2026-12-15: "Device B should verify if there are truly no entities use that deleted image – and if there are some that use it, then do not apply the deletion. Device A will see that the image is still being used, and restore the deleted image." and "no prompts about image deletions on the user's side, please"). app (2026-12-15): `src/sync/repairImages.ts`; `RECOMPUTED_TABLES` in `src/sync/syncColumns.ts`.
- **TAGS-04.18** (data) A picture is deleted only while nothing live uses it: a Delete pressed after a tag, an account, an account group, a budget or a budget group got it as its icon (in another tab, or by a sync) deletes nothing, and the picture moves to the pictures in use.
  Example: the Image tab lists an unused logo; in another tab the user makes it a merchant's icon; pressing Delete in the first tab keeps the logo, which now shows as used by that merchant.
  Source: MTKR-296 (what "unused" means).
- **TAGS-04.19** (data) A tag that comes back on this device (a deleted tag restored on the Tags page, a merge undone) brings back its picture if that picture was deleted meanwhile, as unused while the tag was deleted.
  Example: the merchant Old shop, with an uploaded logo, is deleted; the logo, now used by nothing, is deleted in the Image tab; restoring Old shop on the Tags page shows it with its logo again.
  Source: MTKR-296 (Pavel, 2026-12-15: "if there are some that use it, then do not apply the deletion"; a deleted owner does not count as a use, TAGS-04.12).
- **TAGS-04.20** (screen) After a Delete under "Pictures not in use", the Image tab shows "Picture deleted" with Undo and the seconds left, for 10 seconds; Undo brings the picture back as it was, to the pictures not in use. Only the last delete is offered: a later Delete starts its own 10 seconds. The offer ends when the icon dialog closes, and a Delete that kept a picture now in use offers none.
  Example: the user deletes an old logo by mistake; within 10 seconds he presses Undo, and the logo is back under "Pictures not in use", ready to pick.
  Source: MTKR-296 (Pavel, 2026-12-15: "no prompts about image deletions on the user's side, please"; an Undo instead of a question, the coordinator's call after the review, like TAGS-15.1's toast).
- **TAGS-04.21** (data) Saving a tag, an account, an account group, a budget or a budget group with a picture as its icon brings that picture back if it was deleted meanwhile, in the same write: a dialog may hold a picture as an unsaved pick while another tab deletes it as unused.
  Example: the account dialog holds the Revolut logo, picked but not saved; in another tab the logo, used by nothing yet, is deleted; saving the account keeps the logo, and the account shows it.
  Source: MTKR-296 (Pavel, 2026-12-15: "if there are some that use it, then do not apply the deletion"; review of the first build: on one device no sync runs the repair).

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
- **TAGS-05.7** (data) Nothing blocks removing an other name of a tag: no import rule is consulted.
  Example: an import rule matches the text "REWE MARKT" and Rewe has the other name "REWE MARKT"; the user removes that name: the removal goes through.
  Source: category-vs-tag-decisions §2.5 (Merged names); tags-page-design §4 (What counts as a use, "my call"); CLAUDE.md "Tags" (an import rule's merchant and category are rewritten on a merge, but no word on names). App today (2026-12-10): nothing blocks removing the name; no import rule is consulted, `src/tags/otherNames.ts:137`; `src/db/repositories/TagsRepository.ts:490`. Claude's call 2026-12-10: keep as the app does it. app (2026-12-10): `src/tags/otherNames.ts:137`; `src/db/repositories/TagsRepository.ts:490`.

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
- **TAGS-06.12** (data) A merge keeps the target's own income flag, as it keeps its colour and icon, so the incomes of a merged income category can land in a category that is not one. Decided: kept as built (Pavel, 2026-12-13, MTKR-126).
  Example: Salary (income category) is merged into Misc (no flag): Salary's incomes now sit in Misc, which is not an income category, and a spending budget counts them as refunds.
  Source: budgets-step1-plan "Calls made" 75 ("found during the build", left for Pavel's call); TASKS To Do "Budgets (next)" (open calls from building step 1). See also GAUGE-18.12.
- **TAGS-06.13** (data) A merge cannot be undone: the page offers no Undo.
  Example: after merging Lunch into Everyday, there is no Undo button, and restoring Lunch from "Show deleted" is not offered either (merged tags are never listed).
  Source: ideas decisions (Pavel, 2026-10-28, group 3: "4 — later, narrowed to an Undo right after a merge"); ideas "Too cumbersome" 4; TASKS Done "Tags page" (merged tags cannot come back).
- **TAGS-06.14** (data) A merge also moves a balance correction's category to the target and counts it among the source's uses (TAGS-06.4); a merge synced from another device does the same (SYNC-07.2), and Undo of a merge puts the correction's category back (TAGS-15.1).
  Example: the category Cash diff., on one correction, is merged into Cash differences: the correction now shows Cash differences; Undo within 10 seconds puts Cash diff. back on it.
  Source: MTKR-291 call 3 B (a correction's category is a tag reference like any other); category-optional-design §6.

## TAGS-07 Delete a tag, and bring it back
The user removes a tag he no longer wants, knowing what it will do to the transactions that carry it, and can restore it.
Where: the tag dialog and the Tags page's "Show deleted" (phone and PC)

- **TAGS-07.1** (screen) Delete in the tag dialog asks inline for confirmation, naming the use count: "Used by N transactions or accounts: they keep it, hidden, …", then that they get it back if the tag is restored and that its sub-tags move up one level. A tag with no uses shows no count sentence.
  Example: Delete on a merchant used by 3 transactions and 1 account asks "Used by 4 transactions or accounts: they keep it, hidden, …"; an unused tag asks without the count.
  Source: tags-page-design §6 (Deleting and restoring); category-vs-tag-decisions §2.5 (Deleting). app (2026-12-10): `src/components/tags/TagEditDialog.vue:1084-1087`; the wording is "transactions or accounts: they keep it", not "…and accounts. They keep it…".
- **TAGS-07.2** (data) Deleting is a soft delete. A deleted tag is no longer shown on its transactions and is not suggested, but the transactions keep the reference, so restoring the tag brings it back everywhere.
  Example: the merchant Corner Café is deleted: its 12 transactions show no merchant; after Restore they show Corner Café again.
  Source: category-vs-tag-decisions §2.5 (Deleting). See also SYNC-07.3 and TAGS-07.7 for a tag that another device deleted while it was in use.
- **TAGS-07.3** (data) The children of a deleted tag move up one level, to its parent or, with none, to the top level.
  Example: deleting Food › Everyday leaves its sub-category "Lunch" directly under Food; deleting a top-level Food leaves it at the top level.
  Source: category-vs-tag-decisions §2.5 (Deleting); TASKS Done "Tags and categories — data layer" (repairs lift children).
- **TAGS-07.4** (data) A category that a live expense or income uses cannot be deleted; instead of the confirmation the dialog says "An expense or an income needs a category, so a category one uses can only be merged into another one", with a "Merge into…" button. A category that only transfers or corrections use, or that nothing uses, is deleted after the confirmation (TAGS-07.1), and those rows keep it, hidden (TAGS-07.2).
  Example: Delete on Groceries, which 40 expenses use, shows that sentence and a "Merge into…" button and deletes nothing. Delete on Savings, which only 12 transfers use, asks "Used by 12 transactions or accounts: they keep it, hidden, …" and deletes it; the 12 transfers show no category until Savings is restored.
  Source: category-vs-tag-decisions §2.5 (Deleting), narrowed by MTKR-291 (Pavel, 2026-12-14: "Expenses and incomes always must have a category. Transfers and corrections normally don't have it. Though they may."); tags-page-design §6; tags-and-categories-plan Task A4 (`CategoryInUseError`); category-optional-design §7.
- **TAGS-07.5** (screen) [retired 2026-12-16: replaced by TAGS-07.8; a deleted tag nothing uses is no longer listed; MTKR-333] "Show deleted" on a tab lists the deleted, unmerged tags of that kind below the tree, flat, each with its name, "was under <parent>" when that parent still exists, and a Restore button. Merged tags are never listed.
  Example: Food › Everyday was deleted: the list shows "Everyday", "was under Food" and Restore.
  Source: tags-page-design §2 (Deleted tags, "my call").
- **TAGS-07.6** (data) Restore returns the tag under its old parent when that parent is live, else at the top level.
  Example: Everyday is restored: it returns under Food; had Food been deleted too, it returns at the top level.
  Source: tags-page-design §6.
- **TAGS-07.7** (sync) A merchant, place or journey deleted on one device comes back after a sync when another device, offline, used it in a way the deleting device never saw: it put it on a new transaction, moved onto it a transaction the deleting device had with another one, or merged into it a merchant, place or journey that a transaction uses. It comes back as that device had it, under its old parent, or the parent's nearest live ancestor, or at the top level. A delete made with its uses in view stands (TAGS-07.1): the rows keep it, hidden (TAGS-07.2). Only the device whose sync brings the delete and the new use together counts the restore among its conflicts; the other device takes it back with no note. It stays deleted when, at the sync, both devices hold it deleted (each deleted it, or one had already received the other's delete), and when the deleting device undid a transaction's delete after deleting it (it had that row in view). Only a transaction's merchant, place or journey counts: an import rule, a journey period, a budget's rule or a place's merchant brings nothing back.
  Example: the laptop deletes the merchant "Corner Café", which 3 transactions use; the phone, offline, adds a 4th with it: after both sync, "Corner Café" is back on both devices and shows on all 4 rows. Had the phone added nothing, "Corner Café" would stay deleted on both, hidden on the 3 rows.
  Source: ideas must-have 3 ("The same gap exists for a merchant, location or journey"), decisions on the must-haves (Pavel, 2026-10-28: "3 — no"); category-vs-tag-decisions §2.5; Pavel, 2026-12-10 (decisions record): pick A; stories-build-design §8.3; part 2 pre-flight ruling B2 (only a use the deleting device had not seen restores; a delete with its uses in view stands); part 2 plan, Task A4 (the restore is reported once, by the merge that restores it: a departure from the task's rows 1 and 18, which asked for a note on each device; manager, 2026-12-10); app (2026-12-10): `src/sync/repairTags.ts:195`.
- **TAGS-07.8** (screen) "Show deleted" on a tab lists, flat below the tree, only the deleted, unmerged tags of that kind that something live still uses, each with its name, "was under <parent>" when that parent still exists, and a Restore button; when none is, the toggle is not shown. Something uses a deleted tag when a live transaction names it (merchant, place, journey, #tag or category part), a live account has it as a #tag, a live balance correction has it as its category, a live merchant has it as its default category, a live place has it as its merchant, a live budget, budget group, named period or import rule names it, or a deleted tag under it is used (the deleted parent stays listed). A deleted tag nothing uses is not listed and cannot be restored from the page; it stays in the data, as a tombstone, so that sync carries the delete to the other devices, and it can be created again. Merged tags are never listed.
  Example: a category created a minute ago and deleted with nothing assigned to it does not appear under "Show deleted categories"; Corner Café, deleted while 12 transactions use it, does, and Restore brings it back on them.
  Source: MTKR-333 (Pavel, 2026-12-16: "the fully empty category is deleted forever, not shown in here … this sublist only for categories that have something assigned to them"); the delete stays a soft delete so that sync propagates it (CLAUDE.md, sync columns).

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
- **TAGS-08.7** (data) [retired 2026-12-13: replaced by TAGS-08.8; Pavel ruled that the active tag wins] Looking a tag up by name prefers a main-name match to an other-name match, and then an active tag to an archived one; so an archived tag whose main name matches still beats an active tag that has the name only as an other name. The first half is ruled; the second half is a call the record leaves for Pavel.
  Example: the archived merchant "Edeka" and an active merchant with the other name "Edeka": typing "Edeka" on an account finds the archived Edeka. With two tags of the same main name, the active one wins.
  Source: tags-page-design §6a (my call); budgets-step1-plan "Calls made" 59 (the second half left for Pavel's call).
- **TAGS-08.8** (data) Looking a tag up by name prefers an active tag to an archived one, whatever the match; among active tags a main-name match comes before an other-name match, and likewise among archived ones. An archived tag is found only when no active tag has the name.
  Example: the archived merchant "Edeka" and an active merchant with the other name "Edeka": typing "Edeka" on an account finds the active one. With only the archived Edeka left, it is found.
  Source: MTKR-117 (Pavel, 2026-12-13: "makes sense for the active tag to win. Archived entries shouldn't be shown on UI everywhere in general, only in the archive.").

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
- **TAGS-09.5** (data) [retired 2026-12-13: replaced by TAGS-09.7; Pavel ruled that a deleted income parent's children stay income] Deleting a parent category lifts its children to its own parent, and a child that inherited the income flag then inherits it from there, so it can stop being an income category. The call is made, and the record leaves it for Pavel.
  Example: Salary has the flag empty under Earnings (on); deleting Earnings puts Salary at the top level, where it is no longer income.
  Source: budgets-step1-plan "Calls made" 76 ("found during the build", left for Pavel's call); TASKS To Do "Budgets (next)" (open calls from building step 1). See also GAUGE-18.13.
- **TAGS-09.7** (data) Deleting a parent category lifts its children as before, and a child with no flag of its own that would stop inheriting the parent's own value from its new place gets that value written on itself, in the same transaction, so it keeps its income value. A child with its own flag keeps it; a parent with no flag of its own changes nothing. Only a delete made on this device does this: a delete that arrives by sync lifts the children by the sync repair, which does not write the flag.
  Example: Salary has the flag empty under Earnings (on); deleting Earnings puts Salary at the top level with the flag on, so it is still income.
  Source: MTKR-126 (Pavel, 2026-12-13: "deleting a parent income category should keep children as incomes, yeah"). See also GAUGE-18.14.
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
  Source: category-vs-tag-decisions §2.6 (A location is a circle, decided 2026-10-28); TASKS Done "Tags page" (A location is a circle). See also TXN-08.2 and TXN-08.3 for how places near a position are ranked and offered.
- **TAGS-11.7** (data) A place that is not matched automatically (the dialog's checkbox, on by default) is never filled in by itself but is still offered among the nearby ones; an archived place is never matched by position.
  Example: a weekly market that moves is switched off: a payment near it does not take it by itself but lists it; a closed shop that was archived is not offered at all.
  Source: category-vs-tag-decisions §2.6 (Kept out of automatic matching); TASKS Done "Tags page", "Archive".
- **TAGS-11.8** (screen) The Locations tab has a "Merchant" dropdown beside the filter: Any, No merchant, or each merchant. It combines with the text filter, applies to the list and the map, and starts again at "Any" on each tab visit.
  Example: choosing Rewe on Locations lists the stores linked to Rewe, and the map shows only their circles.
  Source: TASKS Done "Places, journeys, renames and link dropdowns" (Link dropdowns).
- **TAGS-11.9** (screen) On the Locations tab, the filter's text also finds a place by its merchant's names (the merchant's name, other names and merged names; a deleted merchant's names do not count). While text is typed, places found by their own names (name, other names, merged names) come before those found through the merchant, each by name; a parent kept only for its matches ranks by its best child. The Merchant dropdown stays and combines with the text; the map shows the same places as the list.
  Example: places "Rewe online" (no merchant) and "Alexanderplatz" (merchant Rewe); typing "Rewe" lists Rewe online, then Alexanderplatz; typing "markt" lists Alexanderplatz when Rewe's other name is "REWE Markt".
  Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 6: "build as part of the Locations filter (a merchant's name finds its stores)"); Pavel, 2026-12-10 (decisions record, "TAGS-11.9": "Hmm. But if there's a place named "Rewe online", it should be ranked higher than those that have "Rewe" in the linked merchant."); design 2026-12-10 §8.4 (own names first, then through the merchant); `placeMatch`, `orderByMatch` in `src/tags/tree.ts`; `src/views/TagsView.vue` (`matchOf`, `shownTree`). app (2026-12-10): `src/tags/tree.ts:128` (`placeMatch`), `:144` (`orderByMatch`); `src/views/TagsView.vue:319` (`matchOf`), `:328` (`shownTree`).
- **TAGS-11.12** (screen) On the Locations tab, the filter's text also finds a place by its address, ignoring case, accents and punctuation as TAGS-01.12 does. Places found by address come after those found by their own names and those found through the merchant (TAGS-11.9), each by name. A place with no address is not found this way.
  Example: typing "kollwitz" lists "Kollwitz Bakery" first, then "Home", whose address is "Kollwitzplatz 3, Berlin".
  Source: MTKR-100 (ideas nice-to-have 9, "also match a location's address").
- **TAGS-11.10** (screen) The Locations tab has a third view, Map, beside Slim and Detailed, kept per device. It shows every placed location the filter lets through as a circle of its radius in its colour (dashed when not matched automatically) with its icon at the centre; tapping an icon, or Enter on it, opens that place's dialog; a cluster zooms in on a tap, or, when no zoom could split it, lists its places to pick one. The places without a position are counted under the map. The map fits everything on first show and then keeps its view across edits and filtering.
  Example: with 300 places, the Map view shows circles and clustered icons; the line "3 locations have no position" sits under it; tapping Rewe's icon opens Rewe's dialog.
  Source: TASKS Done "Tags page" (Map view on the Locations tab); tags-page-design §10 (2026-10-28).
- **TAGS-11.11** (screen) The map in a place's dialog has a search box, "Search for a place or an address", answered by Photon (OpenStreetMap data, named under the map). It searches only when submitted (Enter or the Search button), never while typing, at most one request a second, and keeps the answer of each query for the dialog's life. Choosing a result puts the pin at its position, and the map follows. Only the typed text goes to the service. Offline, the box says "Search needs a connection; click the map instead." and nothing is sent; a failed search says so, and the map and the typed coordinates still work.
  Example: typing "Kollwitzplatz" and pressing Enter lists up to 5 results; choosing the first puts the pin there; with the device offline, pressing Enter shows "Search needs a connection".
  Source: MTKR-169 (ideas nice-to-have 5, Pavel 2026-10-28: "belongs to the add/edit transaction UI"); `src/components/tags/placeSearch.ts`, `LocationMap.vue`. Not built: offering the found address as a derived value after the pin is placed.
- **TAGS-11.13** (screen) Searching for a place (the Search button, or Enter in the search box) only searches: it never submits the place's dialog, so the tag is not saved and the dialog stays open with its unfinished edits.
  Example: a new place is named "Cafe" and the address is half typed; typing "Marienplatz" in the map's search box and pressing Enter lists results, and the dialog is still open, with nothing saved.
  Source: MTKR-262 (the search's form nested in the dialog's form, found in review of MTKR-169).

## TAGS-12 Describe a journey, and be on one
The user names a trip, sees its dates, continues to the next stage, and ends it, while the phone follows along.
Where: the journey dialog and the Journeys tab (phone and PC); picking a journey in the transaction dialog is TXN's

- **TAGS-12.1** (data) A journey is a trip or stay with a start and an end date; a holiday through several places uses the hierarchy (Summer 2026 › Lisbon, Summer 2026 › Porto), and a parent's dates cover its children. Journeys are the named time periods of REQUIREMENTS.
  Example: Summer 2026 has Lisbon (10–20 Jul) and Porto (21–30 Jul): its dates are 10–30 Jul.
  Source: category-vs-tag-decisions §2.7; REQUIREMENTS "Time Periods"; TASKS Done "Tags and categories — data layer".
- **TAGS-12.2** (calc) Each date is derived from the journey's own transactions and from the journeys under it until the user types it; a derived date is drawn fainter, with "from its transactions" on hover. A typed date has a reset that goes back to derived. With nothing to derive from, the field is empty.
  Example: Lisbon's first transaction is on 10 Jul and its last on 20 Jul: the dates read 10 Jul and 20 Jul, faint. The user types 9 Jul as the start (a flight that left the day before): it is drawn as typed and its reset brings back 10 Jul.
  Source: tags-page-design §3 (Journey), §10 (`derivedStart` / `derivedEnd`); category-vs-tag-decisions §2.7 (Dates). See also TZ-09.1.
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
  Source: transaction-dialog-design §6.8 (Pavel, 2026-11-01: "on or off, nothing more"), §6.8 (it lives on the Journeys tab); TASKS Done "Transaction dialog" (Per-device settings); overrides category-vs-tag-decisions §2.7 (the switch offers to start or join a journey, and the user turns it off by hand). See also TXN-09.1.
- **TAGS-12.11** (sync) The switch is not synced: each device keeps its own, so turning it on on the phone leaves the laptop's as it was.
  Example: the phone turns the switch on; after the sync the laptop's switch is still off.
  Source: category-vs-tag-decisions §2.7 ("per device, not synced"); transaction-dialog-design §6.8 (decided 2026-10-26).
- **TAGS-12.12** (screen) The journeys tab shows the bar with the switch also when there are no journeys at all, above the "Add your first journey" prompt, so the switch can be turned on before the first journey exists. With journeys but none under way and the switch off, the bar stays hidden (TAGS-12.10).
  Example: a new install opens Journeys: the bar reads "No journey under way." with the switch off; turning it on is kept on this device.
  Source: MTKR-225 (transaction-dialog-design §12 "Limits found"; no decision on other UI, so the existing switch is only made reachable).
- **TAGS-12.13** (screen) "Continue journey" closes its dialog only after this device's switch has been written: the new journey is saved, the dialog stays open (Save busy) while the switch is written, and then closes. A switch that cannot be written still lets it close (the bar's switch shows it off).
  Example: Continue journey to Porto: the dialog is still up until the device has stored "On this journey"; then it closes and the switch reads on.
  Source: MTKR-226 (transaction-dialog-design §12 "Limits found", Place and journey); TAGS-12.10.

## TAGS-13 See my tags the same on every device after a sync
The user and his wife edit tags offline on two phones; after the sync each tag is one sensible tag again, and nothing a transaction points at is lost. How the rows are merged is SYNC's; this is what the user sees of a tag afterwards.
Where: the Tags page after a sync (phone and PC)

- **TAGS-13.1** (sync) Tags made offline on two devices with the same kind, parent and name both survive the sync; the Tags page marks each with a "Duplicate" chip and a warning outline, and above the tree explains, "Some tags share a name with another one at the same level, usually because they were created on two devices. Merge them by hand: Edit → Merge into…". The app never merges them itself.
  Example: both phones create the merchant "Rewe" at the top level; after the sync, two "Rewe" rows show the chip and the note; the user opens one and merges it into the other (TAGS-06).
  Source: category-vs-tag-decisions §2.5 (Duplicates); tags-page-design §2 (Duplicates); CLAUDE.md "Tags" (no unique index on names). See also SYNC-07 for the other repairs a sync makes to tags.
- **TAGS-13.7** (sync) A name merged along a chain of merges, even on different devices, still finds the tag at the end of the chain, unless the user has removed it from that tag (TAGS-05.5).
  Example: X is merged into Y on the phone, and Y into Z on the laptop; after the sync, typing "X" finds Z.
  Source: tags-and-categories-plan Task F1 (item 5, ruled); tags-page-design §4 (Lookup).

## TAGS-14 Change tags without rewriting my budgets' past
The user merges, moves or deletes tags, and a budget that names them must not silently change what it counted last October ("I'd prefer that tag renames and merges wouldn't affect the historical budgets", Pavel, 2026-11-14).
Where: the Tags page (phone and PC); the counts themselves are GAUGE's

- **TAGS-14.1** (screen) Before a merge, a move under another parent, deleting a parent that has sub-tags, or changing a category's income flag (GAUGE-02.7), the Tags page works out which budgets' past periods would change and by how much, and shows it first ("Food: October 612 → 655 €, and 4 earlier periods"). When no budget's past would change, the edit goes ahead without asking, and a rename never asks.
  Example: moving Coffee from Food to Leisure changes Food's and Leisure's past: the dialog lists both. Moving a tag no rule reaches saves at once. Renaming Food to Meals asks nothing.
  Source: budgets-design §7.2; budgets-decisions (Pavel, 2026-11-14, question 4); TASKS To Do "Budgets (next)" (Tag edits that would change budgets' past).
- **TAGS-14.2** (screen) The question offers two ways: "Rewrite history", done as asked and enabled only once the user has typed exactly "rewrite history", and "Keep history". "Keep history" is not offered for an income-flag change alone, nor for a save that moves a category and changes its flag when that flag would change a closed period where the tag is (the dialog then says to make the two changes in two saves): the question offers only "Rewrite history", typed as above, and Cancel (GAUGE-02.7). When keeping history would itself change a closed period of a budget (the rules it widens count a merge target's rows from the current period on, and a group keeps them out of a shorter budget below), the question lists those periods under "Keep history", which then also waits for "rewrite history" typed (BUDGET-05.9); a Keep that changes none needs nothing typed.
  Example: with the field empty or holding "rewrite", "Rewrite history" stays disabled; typing "rewrite history" enables it. "Keep history" is available for a merge, a move or a delete; for merging Coffee into Food while the Cafe budget (Coffee, in a group that keeps money out) sits above a weekly Food budget, it lists that budget's closed week and waits for "rewrite history" too.
  Source: budgets-design §7.2 (Pavel, 2026-11-14: "add an option to enter 'rewrite history', or to archive the old one, and create a copy of the tag"); budgets-step1-plan (the tag history task: TagHistoryDialog).
- **TAGS-14.3** (data) Keeping history works so: for a move, the old tag is archived and a copy (its name, other names, look, income flag and details) is made under the new parent, with the sub-tags staying under the archived one; for a merge, the source is archived instead of merged; for deleting a parent, the parent is archived instead. The copy gets no description. The archived tag's description gets a note appended after any text it had, saying what happened ("Replaced by Coffee under Leisure on 14 Nov 2026" for a move, "Replaced by Groceries on 14 Nov 2026" for a merge, "Archived instead of deleted on 14 Nov 2026" for a deleted parent). What it does to budget rules and to a payday period's salary search is BUDGET-09.3.
  Example: Coffee moves from Food to Leisure with "Keep history": the old Coffee stays under Food, archived, with its description ending "Replaced by Coffee under Leisure on 14 Nov 2026"; a new Coffee sits under Leisure; Food's past is unchanged and a budget on Coffee counts both from this period on.
  Source: budgets-design §7.2; budgets-step1-plan (tag history task, "Keep history"), "Calls made" 33. See also BUDGET-09.9 for what happens when keep history is half-applied across devices.

## TAGS-15 Undo a merge right after it
The user merges two tags and sees at once that it was the wrong pair ("an Undo right after a merge, while nothing has touched the tags since", Pavel, 2026-10-28).
Where: the Tags page (phone and PC)

- **TAGS-15.1** (data) After a merge the Tags page shows "Merged “Everyday food” into “Groceries”" with Undo for 10 seconds, the same toast as a deleted transaction. Undo puts back every row the merge changed, exactly as it was, stamps included: the source live again, the transactions' tags and category parts (two parts the merge summed are two again), the accounts' plain tags, a location's merchant, a merchant's default category, the children, budget and named-period histories, import rules, and the target's other names and retired names. All in one database transaction, and the database then equals what it was before the merge. "Keep history" is not a merge and has no Undo.
  Example: Everyday food holds a 5 € part and Groceries a 5 € part of one 10 € transaction; the merge makes it one 10 € Groceries part; Undo makes it two 5 € parts again, and the budget rule and the import rule name Everyday food as before.
  Source: MTKR-106; ideas 2026-10-28 group 3, item 4 (narrowed).
- **TAGS-15.2** (data) Undo is refused, and nothing is written, when any row the merge changed is no longer as the merge left it (a transaction, the target tag, a budget or any other of them edited since); the toast then says "The merge can no longer be undone: something changed since." It is offered only while the page stays open and no tag was created, saved, moved, archived, deleted or restored since.
  Example: after merging Rewe Markt into Rewe, the user renames Rewe and then presses Undo in the still open toast: refused. Leaving the Tags page and coming back offers no Undo.
  Source: MTKR-106.
- **TAGS-15.3** (sync) A sync ends the offer: once a sync has run, the remote may hold the merge, and rows written back with their old stamps would lose to it on the other devices. The Undo record is in memory, never synced.
  Example: the user merges, then taps Sync in Settings and returns to the Tags page: no Undo is offered.
  Source: MTKR-106; docs/scenarios/2026-05-22-database-sync-scenarios.md ("Tag repairs").

## TAGS-16 Put my tags in my own order
The user moves the tags he uses most to the top of their list ("Food is the most frequently used category for me right now, so I'd like to move it to the very top", Pavel, 2026-12-18). The order is among siblings: the live tags of one kind under one parent.
Where: the Tags page (phone and PC); every list of tags follows it

- **TAGS-16.1** (data) Reordering a level stores each tag's position among its siblings (0, 1, 2 …) in the tag's own row, and writes only the tags whose position changes. A tag that is not live, or tags of two kinds, are refused and nothing is written. A reorder ends the offer to undo a merge (TAGS-15.2).
  Example: Food, Bakery and Cars sit at the top of Categories; moving Cars to the top stores Cars 0, Bakery 1, Food 2, and the three rows are written. Moving it back and forth to the same place writes nothing.
  Source: MTKR-352.
- **TAGS-16.2** (screen) The Tags page lists the siblings of a level in the user's order: placed tags by position, then tags never placed (a new tag, one moved under another parent, a child lifted by its parent's deletion, any tag before the first reorder) by name. So a new tag lands last once its level has been ordered. Journeys keep going by date, newest first, and cannot be reordered.
  Example: with Food placed before Cars, a new category "Gifts" shows after Cars; before any reorder all categories show by name, as before.
  Source: MTKR-352; tree.ts `bySiblingOrder`.
- **TAGS-16.3** (screen) Every list of tags follows the page's order: the tag pickers of the transaction dialog and the tag dialog (a parent, a merge target, a merchant's category), the suggestions while a name is typed, and the Transactions filter. A list that is its own thing keeps its own order: journeys by date, and the Locations map and a search typed on the Locations tab by how they match.
  Example: with Food moved to the top of the categories, the category picker offers Food first, then its sub-categories, then the next top-level category, as the page does.
  Source: MTKR-352 ("shown in their lists in the same order they appear on this page").
- **TAGS-16.4** (data) A tag moved under another parent starts unplaced there (after the placed tags, by name), as do the children lifted when their parent is deleted. Merging, archiving and deleting a tag leave the other tags' positions alone; gaps and equal positions are fine: ties go by name, then id.
  Example: Cars is placed 0 under Transport; moved under Leisure it shows last there, by name among Leisure's unplaced tags.
  Source: MTKR-352.
- **TAGS-16.5** (screen) The Reorder button on the Tags page (not on Journeys, not on the map, not while a filter is typed) shows a grip and Up and Down arrows on every row, archived tags included. Dragging works with a mouse (the row), with a finger (rest on the grip a moment) or with the arrows; a tag can only be dropped on a tag of its own level. Done leaves the mode.
  Example: on a phone, the user rests a finger on Cars' grip and drags it above Food: Cars is first, and a screen reader hears "Cars moved to position 1 of 3."
  Source: MTKR-352; the same means as the Accounts page (ACCT-05, MTKR-285).
- **TAGS-16.6** (sync) The order syncs as a column of the tag's row: when two devices reorder, each tag takes the position of its latest-updated copy, and the levels may then hold equal or gapped positions, which show by name, then id, the same on every device.
  Example: the phone moves Cars to the top at 10:00; the laptop moves Cars to the bottom at 10:05: after the sync Cars is at the bottom's position on both.
  Source: MTKR-352; CLAUDE.md "Sync tables".

## Decided, not built yet

- Probable duplicates, not only exact ones: names equal after folding case, accents and punctuation at any level, nearby places with similar names. Source: ideas decisions (Pavel, 2026-10-28, must-have 6: "later, after real data"); TASKS To Do "Later".
- Forgiving search: ignoring accents and punctuation, and matching addresses and descriptions. Source: ideas decisions on the must-haves (Pavel, 2026-10-28: "9 — later"); TASKS To Do "Later".
- A count and a "last used" date per tag; beware false positives (a trip two years ago with another planned does not make its merchants obsolete). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 1: "later"); TASKS To Do "Later".
- From a tag's row, show its transactions in the Transactions list's own filtering UI. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 2); TASKS To Do "CRUD UI".
- Select several tags: merge, move or archive at once (low priority). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 3: "later, low priority"); TASKS To Do "Later".
- Offering the address found at a placed pin as a derived value (the second half of the map search, whose search box is built, TAGS-11.11). Source: ideas nice-to-have 5; MTKR-169.
- A merchant's stores listed in the merchant dialog, with "Add a store" and "Show on the map": not decided (Pavel decided only the Locations filter part, TAGS-11.9, built). Source: ideas nice-to-have 6 (proposal).
- A default category from the place and from history ("usually Clothing"). Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 7: "later, after real data"); TASKS To Do "Later".
- Small Tags page comforts: "Add 'Kaufland'" from a filter with no match, Collapse all and Expand all, the unplaced places as a link, a wrong-keyboard-layout search. Source: ideas decisions on the nice-to-haves (Pavel, 2026-10-28, 15: "later"); TASKS To Do "Later".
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
- A parent delete that arrives by sync lifts a child without writing the inherited income flag onto it (TAGS-09.7 covers a delete made on this device only); a merge keeping the target's flag is decided as built (TAGS-06.12). Source: budgets-step1-plan "Calls made" 75, 76; TASKS To Do "Budgets (next)".
- Whether the same SVG uploaded in two different browsers may make two rows: named as a limit, no decision (TAGS-04.11). Source: icons-design "As built (step 2)" (Not done / limits).
- A true offline run of the Emoji tab was not shown by a browser: the offline behaviour is shown by the precache list. Source: icons-design "As built (step 2)" (Not done / limits).
- Whether an import rule that matches a name blocks removing that name: named as depending on import rules, now built, with no decision (TAGS-05.7). Source: tags-page-design §4 (What counts as a use).
- Whether deleting a category that only transfers or corrections use keeps it on them, hidden, or clears it from them (TAGS-07.4, SYNC-07.10): open call 1 on MTKR-291, built as recommended (kept, hidden) until Pavel answers. Source: category-optional-design §12.

## Gaps and conflicts

## Boundary notes

