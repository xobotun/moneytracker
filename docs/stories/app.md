# The app as a whole: stories

Prefix: APP
Mined: 2026-12-09 at commit a5e2a9e from the docs; compared with the tests and the code on 2026-12-10 (docs/stories/coverage/app.md). Rules sourced to the app say so in Source.
Sources: docs/plans/2026-03-08-nav-position-design.md; docs/plans/2026-02-22-tech-stack-design.md; docs/plans/2026-03-15-persistence-layer-design.md (only what the user sees); TASKS.md Done "Project scaffolding", "Navigation & layout", "Persistence layer", "Transactions list (read-only)", "Transaction dialog" (opening it), "Hide amounts and Show by currency", "Pavel's answers on the refresh (2026-10-30)", and To Do "Polish & operational gaps", "Performance follow-ups", "Known defects / open decisions", "Budgets (next)" (UX review fixes); docs/plans/2026-10-28-transactions-list-design.md §14 (one phone width, Hide amounts); docs/ideas/2026-10-28-tags-accounts-ideas.md item 8; CLAUDE.md "UI rules", "Data & State", "Tech Stack", "CI/CD & Hosting", "Cached (derived) columns" (startup work); REQUIREMENTS.md "Sync", "Currency & Exchange Rates".

The share target is STMT's. How dialogs and filters are carried in the URL is TXN's and TXLIST's; the rules about money being written are RATES'.

## APP-01 Find my way around on a phone and on a PC
The user moves between the app's pages with the navigation that suits the screen.
Where: every page (phone below 768 px, PC from 768 px)

- **APP-01.1** (screen) "Phone" means a window narrower than 768 px, on every page; the navigation switches there too. No page decides phone versus PC at another width.
  Example: at 767 px wide the app shows the phone layout and the top navigation bar; at 768 px it shows the PC layout and the left sidebar.
  Source: CLAUDE.md "UI rules" (One phone width); TASKS Done "Navigation & layout" (one phone width on every page); transactions-list-design §14 "Other rulings" (Pavel).
- **APP-01.2** (screen) With the navigation position on Auto, the PC gets a sidebar on the left that opens on hover and the phone gets a bar at the top.
  Example: a fresh install at 1280 px wide shows icons in a left sidebar that expands with labels when the mouse is over it; at 390 px it shows a top bar.
  Source: nav-position-design "Defaults"; TASKS Done "Navigation & layout".
- **APP-01.3** (screen) The user can place the navigation at the top, bottom, left or right, or back on Auto, in Settings. A saved choice shows at the first paint after a reload and stays on this device.
  Example: on the phone the user picks Bottom; the bar moves to the bottom and its menu opens upwards; after a reload it is still at the bottom; choosing Auto puts it back on top.
  Source: nav-position-design "Layout Behavior", "Settings UI"; TASKS Done "Navigation & layout", "Persistence layer" (settings hydrate on bootstrap); overrides nav-position-design "Persistence" ("No persistence for now").
- **APP-01.4** (screen) A left or right sidebar, and the Auto position on a PC, which is a left sidebar, has three modes: always collapsed (icons only), opens on hover, always expanded. A button at its bottom pins it open or shut for now; the pin is gone after a reload. The mode is chosen in Settings, which offers it for Auto, left and right.
  Example: in "Opens on hover" the user presses the pin: the sidebar stays expanded while the mouse leaves; after a reload it is back to icons that open on hover.
  Source: nav-position-design "Sidebar Collapse Modes", "Settings UI"; TASKS Done "Navigation & layout" (pin resets on reload; chevron flips for a right sidebar). app (2026-12-10): `src/views/useSettingsOptions.ts:241-244`; the app offers the mode on Auto too, which nav-position-design does not mention.
- **APP-01.5** (screen) The sidebar's temporary pin stays across pages and ends on reload: only the pin button sets it and no navigation clears it. This follows TASKS ("resets on reload") over the design's "navigation or page reload".
  Example: The sidebar is pinned open on Transactions and the user opens Accounts: it is still pinned open; a reload ends the pin.
  Source: nav-position-design "Sidebar Collapse Modes"; TASKS Done "Navigation & layout"; TASKS To Do "Known defects / open decisions" (the pin resets on refresh, "intentional"). app (2026-12-10): `src/components/AppSidebar.vue:53-55`; `src/stores/layout.ts:149`.
- **APP-01.6** (screen) Settings is reached by a cog: at the end of the top or bottom bar, and at the bottom of a sidebar apart from the other items.
  Example: on the PC the cog sits at the foot of the left sidebar, in a block of its own below the other items; on the phone it is the last item of the top bar.
  Source: nav-position-design "Nav Items". app (2026-12-10): `src/components/AppSidebar.vue:101-111`; the block has no separator line, which nav-position-design implies.
- **APP-01.7** (screen) The app opens on Transactions; Home is not in the navigation.
  Example: opening the app's root address leads to the Transactions page.
  Source: TASKS Done "Transaction dialog" (Opening it: "`/` leads there; Home left the navigation").
- **APP-01.8** (screen) [retired 2026-12-13: replaced by APP-01.15; the placeholder pages Page Two and About are removed; MTKR-137] The navigation lists Transactions, Import, Budgets, Accounts, Tags, Page Two and About, with Settings behind the cog; the placeholder pages Page Two and About still show.
  Example: The sidebar of a fresh install lists those seven pages in that order, and the cog opens Settings.
  Source: TASKS Done "Navigation & layout" (placeholder pages); TASKS To Do "Polish & operational gaps"; nav-position-design "Nav Items" (the early items, outdated). app (2026-12-10): `src/stores/layout.ts:150-158`.
- **APP-01.9** (screen) On a phone with the navigation at the top, the top bar shows the page's title and the page's own actions (on Transactions: search, Filter and Hide amounts); the page keeps its heading for screen readers only, so the title is not on screen twice.
  Example: on a phone the Transactions page shows "Transactions" once, in the top bar, with search, Filter and Hide amounts beside it; a screen reader still finds the page's heading.
  Source: TASKS Done "Navigation & layout" (phone with the nav at the top); "Transactions list (read-only)" (Top-bar title and actions); transactions-list-design §14 "Other rulings" (No duplicate page titles).
- **APP-01.10** (screen) Only the content area scrolls; the navigation stays where it is. A control reached with Tab is scrolled clear of a pinned bar or a sticky header.
  Example: on a long Transactions list the sidebar or top bar stays in place while rows scroll; tabbing to a row's menu button never leaves it hidden under the pinned filter row.
  Source: TASKS Done "Transactions list (read-only)" (App shell; `usePinnedHeader`).
- **APP-01.11** (screen) A collapsed sidebar, which shows icons only, shows which page is current: the current item has a background and an icon in sky blue, which the others do not.
  Example: with "Always collapsed" on Accounts, the Accounts icon sits on a grey tile and is drawn in sky blue; the other icons have neither.
  Source: TASKS To Do "Known defects / open decisions" (App-wide, found in the budgets browser pass); stories-build-design §2.1 (2026-12-10); app (2026-12-10): `src/components/AppSidebar.vue`.
- **APP-01.12** (screen) [retired 2026-12-12: replaced by APP-09.1; a new page opens at the top of the content area, which contradicts keeping the previous offset; MTKR-272] A new page keeps whatever scroll offset the content area had: the content area is one element for every page, the router does not reset scroll, and focus moves to it without scrolling.
  Example: The user scrolls the Tags page down and opens Settings: Settings opens at the offset the browser leaves, not necessarily at its top.
  Source: TASKS To Do "Polish & operational gaps" (App shell). app (2026-12-10): `src/components/AppLayout.vue:30-36`; `src/router/index.ts:77-80`.
- **APP-01.13** (screen) Resizing the window across the phone width (768 px) and back, on any page, throws no error and leaves the page's header and actions where APP-01.9 puts them.
  Example: on Transactions at 1280 px the user narrows the window to 390 px and widens it again: the search button moves into the top bar and back to the page header, with nothing in the console.
  Source: MTKR-197 (two Vue errors, `insertBefore` and `emitsOptions` of null, from the Transactions seam review); app (2026-12-12): `src/components/transactions/TransactionFilterBar.vue` (the Teleport waits for the bar's slot).
- **APP-01.14** (screen) Opening or reloading a page on a phone with the navigation at the top puts the page's actions in the top bar from the first render, not only after a resize.
  Example: the user reloads Transactions at 390 px: the search, Filter and Hide amounts buttons are in the top bar, not above the list.
  Source: MTKR-271 (the Transactions actions stayed in the page on most cold loads); app (2026-12-12): `src/components/transactions/TransactionFilterBar.vue` (the slot is looked up again once mounted).
- **APP-01.15** (screen) The navigation lists exactly Transactions, Import, Budgets, Accounts and Tags, with Settings behind the cog; there are no placeholder pages, so /about and /page-two show "Page not found" (APP-02.2).
  Example: The sidebar of a fresh install lists those five pages in that order, and the cog opens Settings; opening /about shows "There is no page at this address."
  Source: MTKR-137 (Pavel, 2026-12-13: "Yeah, drop them"); `src/stores/layout.ts`.

## APP-02 Open a link straight to a page
The user bookmarks a page, reloads, or follows a link into the app and lands on that page.
Where: every route (phone and PC)

- **APP-02.1** (screen) A link to any page of the app, or a reload on it, opens that page, not a "not found" page, on the hosted app.
  Example: the user reloads on the Accounts page and sees Accounts again; a bookmark to the Tags page opens Tags.
  Source: CLAUDE.md "CI/CD & Hosting" (the build copies `index.html` to `404.html` so deep links work); TASKS Done "Project scaffolding".
- **APP-02.2** (screen) An address that no page has shows the page "Page not found": "There is no page at this address." and a button "Go to Transactions".
  Example: The user opens `/accounts-old`: the navigation shows, the content area says "Page not found", and "Go to Transactions" leads to the list.
  Source: CLAUDE.md "CI/CD & Hosting" (comes closest: deep links through the 404 copy); stories-build-design §2.1 (2026-12-10). app (2026-12-10): `src/router/index.ts` (the last route), `src/views/NotFoundView.vue`.

## APP-03 Open the app and trust what I see
The user opens the app and sees their data and preferences at once, with nothing flashing or changing under their hands.
Where: app start (phone and PC)

- **APP-03.1** (screen) The app shows nothing until its database is ready and its preferences and currency formats are loaded, so no screen first shows defaults that then change.
  Example: with the sidebar at the right and dark mode on, the first thing painted is already a right sidebar in dark mode, and amounts already carry their currency's symbol.
  Source: persistence-layer-design "Initialization Flow" (no flash of default state); TASKS Done "Currency formats (Pavel, 2026-10-30)" (loaded before the app mounts).
- **APP-03.2** (screen) The page the app opens on shows its content first; other work (such as counting the budgets) starts after it, and a page that needs that work joins it instead of starting it again.
  Example: the app opens on Transactions: the rows show first, and the budgets load afterwards, only when any budget exists. Opening straight on a budget page waits for the same single load.
  Source: CLAUDE.md "Cached (derived) columns" (`ensureLoaded` from `afterFirstPage`; one load at a time, a page entered joins the one in flight); TASKS To Do "Performance follow-ups" (the budgets' load and the page's load joined).
- **APP-03.3** (data) Everything entered stays on the device, across reloads and with no connection or account; nothing needs to be synced for the app to work.
  Example: the user adds an account and a transaction offline, closes the browser and reopens it a day later: both are still there.
  Source: REQUIREMENTS "Sync" (offline-first, fully standalone); persistence-layer-design (local SQLite as the source of truth); TASKS Done "Persistence layer".
- **APP-03.5** (screen) A visual preference shows its new value at once; if saving it fails, it goes back to the old value and the user is told. A stored value that is not valid falls back to the default.
  Example: the user switches the navigation to Left and the layout changes at once; the save fails (storage full) and the layout goes back with an error message.
  Source: CLAUDE.md "Data & State" (purely visual preferences save optimistically); TASKS Done "Persistence layer" (invalid stored values fall back to defaults, revert and report on failure).

## APP-04 Install the app and use it offline
The user puts the app on a phone or a PC like any other app and uses it with no network.
Where: the browser's install option; the installed app (phone and PC)

- **APP-04.1** (screen) The app can be installed and runs as a standalone app on a PC and on a phone, from the browser's own install option.
  Example: in Chrome on the PC the user installs it from the address bar and the app opens in its own window with no browser bars.
  Source: CLAUDE.md "Project" (standalone app on PCs and mobiles); tech-stack-design "PWA & Offline"; TASKS Done "Project scaffolding" (installable, service worker, web manifest).
- **APP-04.2** (screen) After the app has loaded once, every page opens and works with no network; only sync, rates and the first load of a new version need one.
  Example: in airplane mode the user opens Transactions, adds an expense and looks at the Accounts page: all of it works, and the rates last stored are used (RATES-08).
  Source: REQUIREMENTS "Sync" (offline-first); tech-stack-design "PWA & Offline"; CLAUDE.md "Tech Stack" (Offline-first).
- **APP-04.3** (screen) The time-zone lookup works offline, because its boundary data comes with the app.
  Example: offline, picking a place still finds its zone.
  Source: CLAUDE.md "Tech Stack" (Time-zone lookup "so it works offline").
- **APP-04.4** (screen) The app shows no offline banner or icon; the only offline wording is "Refresh rates" (RATES-08.2) and sync's own errors.
  Example: Opening the app in airplane mode shows no sign that the device is offline.
  Source: TASKS Done "Follow-ups from the TASKS review (2026-10-28)" (Offline: "Refresh rates" says the device is offline). app (2026-12-10): `src/money/rateService.ts:15,30`.
- **APP-04.5** (screen) [retired 2026-12-13: replaced by APP-04.6 and APP-04.7; the placeholders are gone] The installed app is named "Money Tracker" (short name "MoneyTracker"), with theme colour #ffffff and the icons `pwa-192x192.png` and `pwa-512x512.png`, which TASKS calls placeholders.
  Example: The home-screen label of the installed app reads "MoneyTracker" with the placeholder icon.
  Source: TASKS To Do "Polish & operational gaps" (Real PWA icons; App branding). app (2026-12-10): `vite.config.ts:62-70,98-110`.
- **APP-04.6** (screen) The installed app is named "Moneytracker" (short name, the home-screen label, "Moneytracker"), and its theme colour and splash background are #e8f5ea, the light green of the icon's tile; the in-app title and navigation text are not changed. The page title is "Moneytracker".
  Example: The home-screen label reads "Moneytracker"; the installed app's window title bar and the phone's status bar are light green, and the browser tab reads "Moneytracker".
  Source: MTKR-139 (Pavel, 2026-12-13: "Moneytracker" is the name; keep the light-green background as a theme colour; no in-app UI changes).
- **APP-04.7** (screen) The app's icon is the green frog with a euro on its tongue, its tile with transparent corners: `pwa-192x192.png` and `pwa-512x512.png` in the manifest, a maskable variant `pwa-maskable-512x512.png` (the tile on the theme colour, inside the safe zone), `favicon.ico` (16, 32, 48 px) and an opaque `apple-touch-icon.png` (180 px, iOS draws transparency black).
  Example: On the phone's home screen the icon is the rounded green tile with no white square around it.
  Source: MTKR-139 (Pavel's image on the ticket, "later revisions may come").

## APP-05 Get a new version
The user wants the new version of the app without losing their data.
Where: the installed app and the browser tab

- **APP-05.1** (screen) [retired 2026-12-13: replaced by APP-05.3 to APP-05.6; a waiting version is now offered, MTKR-283] A new version waits until every tab or window of the app is closed; the app asks nothing and shows no message (`registerType: 'prompt'` with no prompt UI). TASKS says this is not a priority yet.
  Example: A version is deployed while the app is open on the phone; the user keeps working on the old version until they close every tab, then the next open runs the new one.
  Source: TASKS To Do "Polish & operational gaps" (PWA update UX: `registerType: 'prompt'` with no prompt UI). app (2026-12-10): `vite.config.ts:41`.
- **APP-05.2** (data) A new version brings the device's database up to date when it opens, keeping the data; each step is all-or-nothing.
  Example: a version with one more table opens on a phone holding last week's data: the data is still there and the new table is empty; a step that fails leaves the database as it was.
  Source: CLAUDE.md "SQLite Conventions" (Migrations: ordered, each in one transaction, applied by `initDatabase()`); persistence-layer-design "Migrations".
- **APP-05.3** (screen) While a new version of the app is waiting, a small notice at the bottom of the page says "A new version is ready" with a Reload button and a Later button; it does not cover the page, and on a phone it sits above the bottom navigation.
  Example: a version is deployed while the app is open on the phone: the notice appears, the user taps Reload when it suits, and the app opens on the new version.
  Source: MTKR-283.
- **APP-05.4** (screen) [retired 2026-12-14: replaced by APP-05.7 and APP-05.8; Reload in another tab now reloads a page with nothing unsaved too, MTKR-309] Reload switches to the new version and reloads the page; the app never reloads by itself. While a form holds unsaved changes, Reload changes nothing and the notice says to save or close the form first, so typed work is never lost. Reload works the same on a page no service worker controls yet (the first visit, or a page opened with a hard reload, Ctrl+F5), and each tap reloads the page once, at the latest about a second after it.
  Example: the user is adding a transaction and taps Reload: the notice asks them to save or close the form first and the page stays; once the form is closed, Reload works. The user opens the app with Ctrl+F5 and the notice shows: Reload reloads the page once, it opens on the new version, and the notice is gone.
  Source: MTKR-283 (call: the notice waits for the form instead of asking "Discard your changes?"); MTKR-301 (Pavel, 2026-12-14: Reload did nothing after a deploy; after Ctrl+F5 the notice came back, and only the browser's own reload cleared it).
- **APP-05.5** (screen) [retired 2026-12-14: replaced by APP-05.9; Reload in another tab brings the notice back on a page with unsaved changes, MTKR-309] Later hides the notice until the page is opened again; while a version is still waiting, the notice shows again on the next start.
  Example: the user taps Later and keeps working; after closing and reopening the app the notice is back.
  Source: MTKR-283.
- **APP-05.6** (data) An app left open looks for a new version when its page is shown again and about every hour; with no connection the check fails without a message.
  Example: a tab stays open overnight; on opening the laptop the app checks and the notice appears; on a train with no connection nothing is said.
  Source: MTKR-283.
- **APP-05.7** (screen) Reload switches to the new version and reloads the page. A page reloads only on a Reload pressed in it or in another tab or window of the app (APP-05.8). While a form holds unsaved changes, Reload changes nothing and the notice says to save or close the form first, so typed work is never lost. Reload works the same on a page no service worker controls yet (the first visit, or a page opened with a hard reload, Ctrl+F5), and each tap reloads the page once, at the latest about a second after it.
  Example: the user is adding a transaction and taps Reload: the notice asks them to save or close the form first and the page stays; once the form is closed, Reload works. The user opens the app with Ctrl+F5 and the notice shows: Reload reloads the page once, it opens on the new version, and the notice is gone.
  Source: MTKR-283 (call: the notice waits for the form instead of asking "Discard your changes?"); MTKR-301 (Pavel, 2026-12-14: Reload did nothing after a deploy; after Ctrl+F5 the notice came back, and only the browser's own reload cleared it); MTKR-309 (Reload in another tab).
- **APP-05.8** (screen) Reload in one tab or window of the app switches the app's other open tabs and windows to the new version too. One where no form holds unsaved changes reloads with it. One where a form (a transaction, tag, account, correction or budget form) holds unsaved changes does not reload then: the form and what was typed in it stay, and the notice "A new version is ready" with Reload and Later shows there, also after Later. That page reloads by itself as soon as no form in it holds unsaved changes any more (saved, closed or discarded; a Save is written first), or earlier on its own Reload, behind APP-05.7's guard.
  Example: the app is open in two tabs, and in the first the user is typing a new expense of 12,50. In the second they tap Reload: it opens on the new version, while the first keeps the dialog with 12,50 in it and shows the notice. The user taps Save in the first tab: the expense is saved, and the tab reloads on the new version with the expense in the list. A third tab showing the Transactions list, with no form open, reloads with the second.
  Source: MTKR-309 (call, 2026-12-14: a tab with nothing unsaved reloads with the tab that pressed Reload, as before; a tab with unsaved changes reloads by itself once they are saved or closed. Either way no tab stays on the old version under the new one, which can no longer open a page the tab had not opened yet, as the two-build check showed).
- **APP-05.9** (screen) Later hides the notice until the page is opened again, or until Reload in another tab switches the version while a form in this page holds unsaved changes (APP-05.8); while a version is still waiting, the notice shows again on the next start.
  Example: the user taps Later and keeps working; after closing and reopening the app the notice is back.
  Source: MTKR-283; MTKR-309.

## APP-06 Hide my amounts when others can see the screen
The user opens the app in a queue or on a train and does not want balances to show.
Where: Settings; the Transactions page's header; every page with amounts (phone and PC)

- **APP-06.1** (screen) Hide amounts is a per-device switch in Settings and also a toggle on the Transactions page: an icon button in the phone's top bar, a labelled button on the PC, filled while on, announcing its state. Both flip the same setting.
  Example: on the phone the user taps the eye icon in the Transactions top bar; the setting in Settings now reads on; turning it off in Settings clears the toggle on Transactions.
  Source: TASKS Done "Hide amounts and Show by currency"; "Transactions list (read-only)" (the toggle); transactions-list-design §14 (CP 7).
- **APP-06.2** (screen) While it is on, every money amount is replaced by a "•••" button that shows the amount once pressed, and is a "•••" again when the user leaves the page. The amount is not in the page until then.
  Example: on the Accounts page every balance is a "•••" button; the user presses the Wallet one and the amount shows; opening Tags and coming back hides it again.
  Source: TASKS Done "Hide amounts and Show by currency" (blurred until tapped, until leaving the page); ideas item 8 (a per-device toggle that blurs balances and totals until tapped). app (2026-12-10): `src/components/MoneyText.vue:76-90`; the code hides the value (it is left out of the DOM) where TASKS Done and ideas item 8 say blurred.
- **APP-06.3** (screen) It covers every amount: rows, ≈ lines, balances, day headers, and the amounts in the budget dialogs.
  Example: on Transactions the row amounts, the ≈ line, the day's spent and earned and the statement's balance are all blurred; in a budget's dialog the limit is too.
  Source: transactions-list-design §14 (Hide amounts: every amount goes through one component); TASKS To Do "Budgets (next)" (UX review fixes: Hide amounts masks every amount in the budgets dialogs).
- **APP-06.4** (screen) Showing one amount of a row shows all of its amounts.
  Example: a transfer row with "From account" and "Paid" amounts: tapping one reveals both.
  Source: transactions-list-design §14 (Hide amounts: "showing one amount of a row shows all of its amounts").
- **APP-06.5** (screen) On the Transactions page a hidden amount keeps its − or + sign and its colour; on the Accounts page a hidden amount hides its minus with the value.
  Example: an expense of 8.40 € on Transactions shows its minus and no digits; a credit card at −500.00 € on the Accounts page shows no minus either.
  Source: transactions-list-design §14 (Hide amounts keeps the signs; 7C: the Accounts page hides the minus with the value, as before).
- **APP-06.6** (screen) With Hide amounts on, a hidden amount is a placeholder button labelled "Amount hidden, show it" for screen readers; nothing blurs the app-switcher preview.
  Example: With Hide amounts on, a screen reader on Accounts reads "Amount hidden, show it" instead of the figure.
  Source: ideas item 8 ("Edge cases: screenshots and the app switcher preview; screen readers (announce 'hidden')"). app (2026-12-10): `src/components/MoneyText.vue:80-82`.
- **APP-06.7** (screen) A hidden amount gives no hint of its value: the mask is always "•••", a hidden ≥ or ≤ bound shows no relation (only ≈, which never flips) unless the sign is kept, and on the phone the "= " before a running balance shows only with the balance.
  Example: a hidden Accounts total with a missing rate reads "•••" whether it is positive or negative; a hidden balance on a phone Transactions row has no "= " until pressed.
  Source: MTKR-134.

## APP-07 Switch between light and dark
The user wants the app to look right in the daylight and at night.
Where: Settings → Visual (phone and PC)

- **APP-07.1** (screen) Settings has a dark mode switch and a theme preset choice; the whole app follows the choice, and a choice is kept on this device after a reload.
  Example: the user turns dark mode on; every page and dialog turns dark, including group blocks on the Accounts page (ACCT-01.7); after a reload it is still dark.
  Source: TASKS Done "Navigation & layout" (Settings page: theme preset switcher, dark mode toggle), "Persistence layer"; REQUIREMENTS "Sync" (the SQLite `settings` table: layout, theme; per device).
- **APP-07.2** (screen) A fresh install starts light: the store starts with `isDark` false and nothing reads the device's colour-scheme setting.
  Example: A phone set to dark opens the app for the first time: the app is light until the user toggles dark mode.
  Source: TASKS Done "Navigation & layout" (dark mode toggle, no default stated). app (2026-12-10): `src/stores/layout.ts:136`.

## APP-08 Find the same controls behaving the same on every page
The user learns one page and the others behave the same way.
Where: every page and dialog (phone and PC)

- **APP-08.1** (screen) Every action is a button that shows a hover and a focus state: no bare icon or plain text with a click handler. A custom picker (icon tiles, colour swatches) shows a hover too.
  Example: hovering a tile in the icon picker highlights it; tabbing to a delete icon shows a focus ring.
  Source: CLAUDE.md "UI rules" (Clickable things look clickable).
- **APP-08.2** (screen) An icon button carries a text label where there is room: below 768 px the icon alone, from 768 px the label too, and always an accessible name that names its target.
  Example: at 1280 px the row's button reads "Edit" beside its icon; at 390 px only the icon shows; both are named "Edit Cash" for a screen reader.
  Source: CLAUDE.md "UI rules" (Icon buttons carry a text label; One phone width); transactions-list-design §14 "Other rulings" (every `sm:` became `md:`).
- **APP-08.3** (screen) A list that sizes its parts by its own width can show an action's label from 64 rem of list width and puts the row actions behind the ⋯ menu below it, with the sidebar open or shut; phone versus PC stays at 768 px.
  Example: a budget's transaction list 60 rem wide on the PC shows ⋯ menus; at 66 rem it shows the labelled buttons; at 390 px it shows ⋯ menus.
  Source: CLAUDE.md "UI rules" (One phone width: the container variant); TASKS To Do "Budgets (next)" (a budget's row actions behind the ⋯ menu when its list is under 64 rem wide).
- **APP-08.4** (screen) A dialog with fields refuses a save only after the first Save attempt, and then goes to the first refused field; closing it with changes asks "Discard your changes?". The budgets, tags, accounts and account-group dialogs share this.
  Example: the user presses Escape on an account dialog after typing a name: "Discard your changes?" asks; an empty dialog closes at once (ACCT-03.8, ACCT-03.9).
  Source: TASKS To Do "Budgets (next)" (UX review fixes: one pattern for refused saves, the "Discard your changes?" question); ACCT-03.8, ACCT-03.9.
- **APP-08.5** (screen) Escape on a focused, closed select of a dialog (a Select, MultiSelect, AutoComplete or TreeSelect) closes the dialog like Escape anywhere else in it; an open list closes first and the dialog stays. A Popover's select is left alone.
  Example: in a dialog the user focuses a Select, leaves it closed and presses Escape: the dialog closes (or asks "Discard your changes?" when it holds changes); with the list open, the first Escape closes the list only.
  Source: TASKS To Do "Known defects / open decisions" (App-wide, found in the budgets browser pass); stories-build-design §2.1 (2026-12-10); app (2026-12-10): `src/composables/selectEscape.ts` (all four kinds, by their `data-pc-name`), installed by `startAppWide()` in `src/startupWork.ts`; the transaction dialog's own Escape listener skips an Escape already prevented, so a closed select asks "Discard your changes?" once (`src/components/transactions/dialog/TransactionDialog.vue:625`, stories build part 2, Z2).
- **APP-08.6** (screen) A select is named by its visible label, not by the value it shows: a screen reader on the select reads "Kind", not "Calendar month".
  Example: on the period dialog, the select under "Kind" is announced as "Kind" whichever period kind is picked.
  Source: MTKR-198 (TASKS "Known defects / open decisions", budgets browser pass P7); every `<Select>` carries `aria-labelledby` (the label's id) or `aria-label`, checked over `src/` by `src/components/__tests__/selectNames.spec.ts`; a `<label for>` names nothing, since PrimeVue's combobox is a span.
- **APP-08.7** (screen) Escape pressed in an AutoComplete of a dialog right after typing, before its search has shown the list, closes nothing: the dialog stays. Once the search has settled, Escape works as APP-08.5 says.
  Example: in the tag dialog the user types "Cof" into a search-as-you-type field and presses Escape within a third of a second: the dialog stays open; a second Escape, with no list, closes it (or asks "Discard your changes?").
  Source: MTKR-222; `src/composables/selectEscape.ts` (the typing listener, 400 ms window).
- **APP-08.8** (screen) A dialog's footer question ("Discard your changes?", "Delete this transaction?") keeps its two buttons together: the question, then the keep button and the confirming one on one row, the confirming one in the danger (red) style; where they do not fit beside the question (a phone), the pair goes under it as a unit.
  Example: at 390 px "Discard your changes?" stands above "Keep editing" and a red "Discard" side by side; at 1440 px all three share one row.
  Source: MTKR-278; UX review 2026-12-13 (discard-question-phone-layout); `src/components/FooterQuestion.vue`.
- **APP-08.9** (screen) Every dialog's header close button (✕) shows the word "Close" beside the icon from 768 px, and the icon alone below it, with the accessible name kept.
  Example: the account, tag and balance-correction dialogs at 1440 px show "✕ Close" like the transaction dialog; at 390 px only the ✕.
  Source: MTKR-278; UX review 2026-12-13 (close-button-label-differs); `src/assets/main.css` (`.p-dialog-close-button`).

## APP-09 Open a page at its top
A page opens at its top whatever the page before it was scrolled to.
Where: every page (phone and PC)

- **APP-09.1** (screen) A new page opens at the top of the content area, not at the offset the previous page had; a change of the query only (a filter, a tab, a jump to a date) keeps the offset. A page that places its own list when it opens (Transactions at today or at a jumped-to day) keeps its own place.
  Example: the user scrolls the Accounts page down 300 px and opens Tags: Tags shows from its first row; on Transactions, choosing an account filter leaves the scroll where it was.
  Source: MTKR-143; `src/components/AppLayout.vue`.

## APP-10 List group headers stand out
A list that groups its options names each group on a header that is easy to tell from the rows.
Where: every list of a Select, MultiSelect, Listbox or AutoComplete with option groups (the account pickers, the zone picker, the Transactions filter's accounts), phone and PC, light and dark

- **APP-10.1** (screen) A group header ("IDBank", "Other accounts", "Frequent") sits on a band darker than the rows, in the light and in the dark scheme, with its vertical padding close around the text; the rows keep their own padding and gaps. A header with no label stays hidden (STMT-03.21).
  Example: in the transaction dialog's From picker, "IDBank" and "Other accounts" are darker, slimmer bands between the account rows; the rows under them are as tall as before.
  Source: MTKR-332; `src/assets/main.css` (the option-group rule).

## APP-11 A wide row shows which buttons are its own
A row that runs wide with buttons at its right end lights up as one, so the eye can follow it from its icon to its buttons.
Where: the Tags page (every kind, Slim and Detailed, and its deleted tags), the Accounts page (cards, by currency, archived), a budget's moves, the import's rules, device files and file list; PC only, light and dark

- **APP-11.1** (screen) On a PC, a row of those lists takes a faint band over its whole width while the pointer is over it or focus is inside it (Tab to a button), in the light and in the dark scheme. The band is fainter than a secondary text button's own hover, and a hovered button still stands out from it; the row's size and place do not change. A phone, which has no hover, looks as before.
  Example: on Tags, Categories, Detailed, hovering "Fees" lights the whole line from its icon to "Add" and "Edit"; pointing at "Edit" darkens only that button on top of the band.
  Source: MTKR-335, MTKR-339; `src/assets/main.css` (the `row-hover` rule).

## APP-12 A swipe down does not reload the app
A swipe down at the top of a page scrolls nothing and never reloads the app.
Where: every page and dialog on a phone, in the installed app and in a browser tab; a PC has no such gesture

- **APP-12.1** (screen) Pulling down at the top of a page, or past the end of a list or dialog, does not trigger the browser's pull-to-refresh: the document and `<main>` take no vertical overscroll, so the swipe is not handed up to the browser. Inner lists still scroll normally. Not verified on a device (headless browsers show no pull-to-refresh).
  Example: the user opens Settings in the installed app on Android, starts a sync and swipes down at the top of the page: the page stays, the sync goes on.
  Source: MTKR-388; `src/assets/main.css` (the `overscroll-behavior-y` rule).

## APP-13 Get my data back when the database on this device is damaged
The database on this device is damaged, whatever the cause (a sync cut off halfway, a browser fault): pages fail to load, or the app does not start. The user saves the file, then loads their data again from the remote.
Where: the startup error screen, Database repair (in Settings, and as a screen of its own at the address `?repair`) and the pages' error lines; phone and PC

- **APP-13.1** (screen) When the app cannot start, it shows what failed, a Reload button and Database repair (APP-13.4, APP-13.5) instead of the app. The address `?repair` opens Database repair as a screen of its own, with "Back to the app", without opening the database.
  Example: the first bytes of the database file are damaged; the app opens on "Moneytracker couldn't start" with "file is not a database", Reload, "Export the database file" and "Load again from the remote".
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).
- **APP-13.2** (sync) Before the first upload of each app session (a page load), a sync checks the database with SQLite's integrity check; until it has passed, nothing is uploaded. Once it passed, later uploads of that session skip it, and a session that never uploads never runs it. When the check finds a problem, or cannot run, that upload and every later one of the session are refused, and each sync stops with a message that the database on this device is damaged and that Database repair in Settings can help. This holds for Sync now and the automatic sync alike. The fresh database a Load again makes (APP-13.7) counts as checked in the session that made it. A sync that fails while reading this device's database, importing the remote's copy or merging it runs the check right then, unless it passed this session, and a failed check makes that a stop at a damaged database too. Once the check has failed, every later sync of the session stops at its start, downloading and merging nothing. After such a stop the navigation's warning says "Database damaged" at once and opens Database repair.
  Example: a torn database has a row missing from an index; the first sync after the app opens ends "Sync stopped: the database on this device is damaged, so nothing was uploaded." and the remote keeps its last commit; a whole database is checked once, about 6 seconds on a phone at 12,000 transactions, and the uploads after later edits of that session start at once. A torn file whose merge fails with "FOREIGN KEY constraint failed" is checked then, and the sync stops at a damaged database.
  Source: MTKR-388 (decided by the coordinator, 2026-12-23: once per session, since the check holds the database for seconds on a phone and a file is torn only by a write a reload cut off).
- **APP-13.3** (screen) When a page's read fails because the database is damaged (SQLite's error code for a damaged or foreign file, or its words "database disk image is malformed" or "file is not a database"), the page's error line also says the database looks damaged and offers "Open Database repair", which opens the repair screen. Settings' sync error line does the same only for a sync stopped by the check (APP-13.2), never from the words alone: a sync's error may come from the remote. A remote copy that cannot be opened or read as a database (a damaged or foreign file on S3 or Supabase) stops the sync with a message that the copy on the remote is damaged or is not a database and that this device's database was not changed, and offers no repair. Any other error shows its text alone.
  Example: Transactions shows "Could not load the transactions. database disk image is malformed", then "The database on this device looks damaged." and the button; "database is locked" shows no button; a bucket whose database file is plain text gives "Sync stopped: the copy on the remote is damaged or is not a database (file is not a database)." with no button.
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).
- **APP-13.4** (data) Database repair saves the app's database file as the browser holds it, read without SQLite, as `moneytracker-<today, YYYY-MM-DD>.sqlite`, so it works when SQLite cannot open the file. The import's database (`moneytracker-import-…`) and the damaged copy kept by APP-13.6 (`moneytracker-damaged-…`) each get their own button, shown only when this device has them. Settings always shows the section.
  Example: pressed on 23 Dec 2026, the browser saves `moneytracker-2026-12-23.sqlite`; a SQLite tool opens it, and its integrity check reports the damage.
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).
- **APP-13.5** (screen) "Load again from the remote" is offered only when the sync provider has every field a sync needs; otherwise one line says it is not available, and APP-13.8 is offered. It asks first: changes made on this device that never synced will be lost (on a device that never synced: everything entered on it), the settings kept only on this device (such as the base currency, the theme and the date formats) go back to their defaults, and a copy kept by an earlier repair is replaced, with "Export the database file" in the question. Cancel changes nothing, and so does a browser that refuses to store the request.
  Example: on a phone that synced yesterday, the question says changes that never synced will be lost; the user exports the file, then confirms with "Load again".
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).
- **APP-13.6** (data) A confirmed Load again forgets this device's last-known remote state and its last sync's summary, and the sync base goes with the old file; the provider settings, the device name and the last seen remote stay. At the next start, before the database opens, the damaged database is kept on this device as one copy, replacing any older kept copy, and then deleted. A copy that cannot be kept stops it with nothing deleted.
  Example: the phone named "Phone 1a2b" keeps its GitHub repository, token and name; Settings shows "Never synced from this device" until the next sync; one damaged copy dated today is kept.
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).
- **APP-13.7** (sync) After a Load again, the app starts on a fresh database and runs one sync into it, whatever the connection (a metered one too). From keeping the damaged file to the end of that sync, the Load again holds the sync's lock: no other tab of the app syncs, uploads or runs a Load again meanwhile, and a tab opened or reloaded meanwhile waits, then opens the app once the Load again is done. The sync merges the remote's rows in and never uploads the fresh database over the remote, even when the remote was this device's own last upload, and that is no name clash. The app opens once the sync worked. A sync that fails says why, keeps the database empty, and offers Try again or opening the app without the data, which a later sync brings. When the app closes before that sync has worked, its next start empties the database again and syncs anew.
  Example: the phone's last upload holds 40 accounts; after the Load again they are back, and the remote still holds all 40. A second tab opened during the Load again shows that it waits, then opens the app with the 40 accounts; it uploads nothing.
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).
- **APP-13.8** (data) When no sync provider has every field a sync needs, Database repair offers "Start with an empty database" instead of loading again; with a complete provider it is not offered. It asks first: everything on this device will be gone, with "Export the database file" in the question. Confirmed, it forgets the last-known remote state and the last sync's summary as a Load again does, keeps the damaged database as the one kept copy (APP-13.6), and the app starts again on a fresh database with nothing in it. Cancel changes nothing.
  Example: a phone with no sync set up cannot open its database; the user exports the file, confirms "Start empty", and the app opens with no accounts; one damaged copy dated today is kept.
  Source: MTKR-388 (decided by the coordinator, 2026-12-23).

## Decided, not built yet

- Radix Vue for headless custom components, when PrimeVue is too opinionated. Source: tech-stack-design "Styling & UI"; CLAUDE.md "Tech Stack" ("planned — not installed yet").
- An undo after discarding a dialog's changes, app-wide. Source: TASKS To Do "Budgets (next)" (UX review fixes, "Later").

## Declined or undecided

- Supabase auth and PostgreSQL as the app's backend: planned in the early design, "not used yet"; sync is through the providers of SYNC. Source: tech-stack-design "Key Architectural Notes"; CLAUDE.md "Tech Stack".
- OPFS as the local store: replaced by IndexedDB-backed storage; the early designs' OPFS lines no longer hold. Source: persistence-layer-design (status line); TASKS Done "Persistence layer".
- Safari and Firefox behaviour of the new shell's keyboard focus and scrolling: checked only in Chromium, no decision. Source: TASKS To Do "Polish & operational gaps" (App shell).

## Gaps and conflicts

- None open.

## Boundary notes

