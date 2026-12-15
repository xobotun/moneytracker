# moneytracker
My attempt at making a money tracker I'd like to use

**Try it:** https://xobotun.github.io/moneytracker/ (GitHub Pages; it always serves the latest deployment of `main`).

[![Deploy](https://github.com/xobotun/moneytracker/actions/workflows/deploy.yml/badge.svg)](https://github.com/xobotun/moneytracker/actions/workflows/deploy.yml)

## Install the app

Moneytracker is a PWA (progressive web app): the same site, installed so it opens in its own window, with its own icon, and keeps working without a connection. There is nothing to download from a store. Open https://xobotun.github.io/moneytracker/ once while online, then install it. The exact menu names differ between browser versions; look for "Install" or "Add to Home Screen".

- **PC (Chrome or Edge):** click the install icon at the right end of the address bar, or open the browser menu and choose "Install Moneytracker" (Chrome: under "Cast, save and share"; Edge: under "Apps").
- **Android (Chrome):** open the ⋮ menu and choose "Install app" (or "Add to Home screen").
- **iPhone and iPad (Safari):** tap Share, then "Add to Home Screen". Other iOS browsers do not offer it.

The installed app is named "Moneytracker".

### Offline

The app's code, styles, fonts, the emoji picker data, the PDF reader and the time-zone lookup are saved on the device when the app loads (the build fails if they are not), and your data lives in a database in the browser, so you can open the app, add and edit transactions, and read statements without a connection. Syncing and fetching exchange rates need a connection.

### Updates

The app updates itself in the background. When a new version has been downloaded, the notice "A new version is ready" appears with "Reload" and "Later"; the old version keeps running until you press Reload. If a form holds unsaved changes, the notice asks you to save or close it first.

### Sending statements to the app (Android)

On Android, an installed app can receive files from other apps: share a CSV or PDF bank statement to Moneytracker from the share sheet and it opens the Import page with the files. If "Moneytracker" is missing from the share sheet after an update, reinstall the app. (Not offered by iOS Safari.)

### Shortcut

The installed app has a "New expense" shortcut (long-press its icon on Android, or right-click it on a PC where the system supports app shortcuts).
