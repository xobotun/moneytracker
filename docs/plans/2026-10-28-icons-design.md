# Icons: Design

**Status:** Decided with Pavel, 2026-10-28. Steps 1 and 2 built (see "As built" at the end).
**Applies to:** everything with an icon — tags, accounts, account groups, budgets and budget groups (one `LookFields` pair of pickers in each of their dialogs).

---

## 1. Intent

Today an icon is a PrimeIcons name. A merchant wants its logo (Rewe, Edeka, Amazon), some names are best as a word in a typeface (C&A in Helvetica, the Armenian SAS in Times), and an emoji is often the quickest pick. Developers may add another icon pack later. One icon model and one picker serve all of it.

**Non-goals:** user-installed icon packs; animated images; editing images in the app (cropping beyond fitting).

---

## 2. Kinds of icon

An icon is a small typed value, stored as a JSON object in the existing `icon` column (`TEXT … CHECK (icon IS NULL OR json_valid(icon))`; NULL = inherited from the parent, for tags). Migration 002 is edited in place (no real data yet).

| Kind | Stored as | Notes |
|---|---|---|
| Icon from a pack | `{"kind":"set","set":"pi","name":"shop"}` | PrimeIcons is the set `pi`. |
| Emoji | `{"kind":"emoji","emoji":"🛒"}` | Looks as each device's system draws it. |
| Image | `{"kind":"image","image":"<image id>"}` | An uploaded picture, or a word made in the Text tab. See §3. |

So drawing knows three kinds only. **A word is an image:** the Text tab makes an SVG of it — up to about 6 characters, shrunk to fit the circle, in a font (below), bold or not, with its own text colour and background colour, not the tag's (a new one starts with the tag's current colour as background and a readable text colour, white or black). The image row keeps the settings it was made from (§3), so the Text tab can reopen it to change it; a change makes a new image.

- **Icon packs** are registered in code (`src/icons/`): an id, a label, its icon names, and how to draw one. Adding a pack is a new entry and a lazy import; nothing changes in the data. An icon from a pack or of a kind this build does not know (synced from a newer app) draws as the kind's default icon, never as an error.
- **Fonts** are system font stacks only, so nothing is downloaded: Sans (Helvetica, Arial), Serif (Times New Roman, Times), Mono, Condensed; plus bold.
- SVG text uses the fonts of the device that shows it, so a word looks slightly different across systems (Helvetica on Apple, Arial or a lookalike elsewhere). Identical everywhere would take converting the letters to outlines with bundled font files (a few hundred KB) — a possible later option, not now.

---

## 3. Images

- A synced `images` table holds them: `id` (a UUIDv5 of the content's SHA-256, so the same logo added on two devices is one row, and twenty stores share it), the media type, the content, its size, `source` (JSON: the Text tab's settings for a word; NULL for an upload), and the sync columns. A picture's content never changes; a new picture is a new row. (Since MTKR-296 a picture nothing uses may be deleted, and putting it again brings its row back: see "As built (MTKR-296)" below.)
- **A word** is an SVG the app writes itself (the text escaped), stored like an uploaded SVG and cleaned the same way.
- **Raster pictures** (PNG, JPEG, WebP, …) are scaled down on the device to fit 256×256, keeping their proportions on a transparent background, and stored as WebP.
- **SVG stays vector**, made safe three ways: on upload it is cleaned (DOMPurify with the SVG profile: no scripts, event handlers, `foreignObject` or external references); it is only ever drawn as an image (`<img>` / data URL), where browsers run no scripts and load nothing. An SVG over 100 KB (after cleaning) shows a warning — every device syncs it — with a "Use it anyway" button; only one over 1 MB is refused.
- Images load by id on demand and are cached for the session; a badge whose image is missing (not synced yet) draws the kind's default icon.

---

## 4. Drawing

One badge component draws every kind everywhere: rows, chips, picker options, dialogs, the accounts page and the map pins (which need the same badge as an HTML string for Leaflet).

- **Pack icon:** as today — the icon in a readable colour on the tag's colour.
- **Emoji:** on a light tint of the tag's colour.
- **Image:** the picture inside the circle on a neutral background, with the tag's colour as a thin ring, so a logo is not drowned in colour. A word fills the circle with its own background, so it shows the ring only.
- Small renderings (chips, picker options) show a small badge for every kind but the pack icon, which stays a bare icon in the tag's colour.

---

## 5. Picker

- The quick picks (PrimeIcons) stay in the edit dialogs.
- "All icons" becomes a dialog (full screen on a phone) with tabs:
  - **Icons** — one per installed pack, searchable (today's list).
  - **Emoji** — a full, searchable emoji picker library, loaded only when the tab opens, with its emoji data bundled with the app (not fetched from a CDN), so it works offline.
  - **Text** — the text, the font, bold, the text colour and the background colour, with a live preview; saving makes the word's image. Opened on an icon that is a word, it starts from that word's settings.
  - **Image** — choose a file (raster or SVG); a preview of the result; for an SVG over 100 KB a warning with "Use it anyway"; an error for one over 1 MB or a file that is no image.

---

## 6. Build order

1. The data model (icon JSON in tags, accounts and groups; the `images` table, synced), the icon packs registry, the badge, and every place that draws an icon switched to it.
2. The picker dialog with its four tabs, image import (downscaling, SVG cleaning), the emoji library.

---

## As built (step 1)

2026-10-28. The data model, the packs registry, the badge, and every place that draws an icon.

- **Value:** `src/icons/types.ts` — `Icon` is `set` / `emoji` / `image`, plus `unknown`: anything that is not exactly one of the three (another kind, a field more or less) keeps its column text and is written back unchanged. Known kinds are written with a fixed key order; saves compare icons as stored text (`sameIcon`), so an untouched save still writes nothing. A `set` icon of a pack this build lacks stays a `set` icon and draws the default. Column mappers `iconToColumn` / `iconFromColumn` (+ nullable).
- **Images:** the `images` table is in migration 002, first in `SYNC_TABLES`; its timestamps are in `EQUALITY_IGNORED_COLUMNS` like those of `applied_rates`, so the same picture put on two devices is one row and no conflict. Id: `nameBasedId('images', <SHA-256 hex of the stored text>)` (the base64 for WebP); the media type is not part of the key. `ImagesRepository.put` is `INSERT … ON CONFLICT DO NOTHING` (not `OR IGNORE`, which would swallow a CHECK failure); since MTKR-296 it is `ON CONFLICT DO UPDATE … WHERE` the row is deleted, which brings a deleted picture back and still writes nothing over a live one. `useImagesStore` reads by id and keeps the data URL; a miss is retried on the next `load`.
- **Packs:** `src/icons/sets.ts` (PrimeIcons as `pi`), with `QUICK_ICONS` and `iconLabel`.
- **Default icon** (drawn for an unknown kind or pack icon and while an image loads or is missing): the kind's (`KIND_ICONS`, carried as `TagLook.fallback`), `wallet` for accounts, `folder` for groups (their new-group icon).
- **Drawing:** `src/icons/face.ts` decides what a badge shows; `IconBadge.vue` (was `AccountBadge.vue`) and `badgeElement.ts` (the map pins, built with DOM APIs) render it. An emoji's tint is per theme: light (OKLCH L 0.92) in the light theme, dark (L 0.36) in the dark one. A picture sits on white in both themes; an upload is inset 15 %, a word (`source` set) fills the circle. Inline (chips, picker options) a pack icon is a bare icon as wide as the tiny badge, so labels line up.
- The quick picks and the "all icons" popover still pick PrimeIcons only; the "all icons" tile shows a picked emoji or picture.

---

## As built (step 2)

2026-10-28. The icon dialog, image import, the emoji library.

- **Dialog:** `IconDialog.vue`, opened from the "all icons" tile of `IconPicker.vue` (the popover is gone; the quick picks stay). A PrimeVue Dialog, full screen below `sm`, with Tabs: Icons, Emoji, Text, Image (`IconsTab` / `EmojiTab` / `TextTab` / `ImageTab.vue`). Picking or saving in any tab sets the icon and closes. It opens on the tab of the current icon: an emoji on Emoji; an image whose `source` reads as a word (`wordFromSource`) on Text with those settings; another image on Image, showing it; anything else on Icons. Every open PrimeVue dialog hears Escape, so `IconPicker` exposes `v-model:open` and the tag, account and group dialogs ignore Escape while it is open. Previews use `IconBadge` with a `preview` picture (an unsaved image) and a new `xl` size.
- **Icons tab:** one searchable section per pack in `ICON_SETS` (today PrimeIcons).
- **Emoji tab:** [emoji-picker-element](https://github.com/nolanlawson/emoji-picker-element) — a small, maintained, accessible web component with search and skin tones (1.29, 2026), taking its data from a URL, which suits a bundled asset; emoji-mart (the alternative) last released 5.6.0 in April 2024. `src/icons/emojiPicker.ts` is imported when the tab first opens; its data (`emoji-picker-element-data`, English, emojibase) is a build asset imported with `?url` and passed as `dataSource`, so nothing comes from a CDN. Lazy cost: the picker chunk is 40 KB (14 KB gzip), the data 440 KB (74 KB gzip); the library keeps the data in its own IndexedDB after the first load. The service worker precaches both: `workbox.globPatterns` adds `json` (and `woff2`, so the PrimeIcons font is there offline too). The picker takes the app's theme (a `dark` / `light` class) and PrimeVue's colour tokens. Only an emoji from the picker can be chosen.
- **Text tab:** text (up to 8 characters; 6 read best), font (Sans, Serif, Mono, Condensed — system stacks in `WORD_FONTS`), bold (on for a new word), text colour and background colour (`ColourPicker`), previewed at every badge size. A new word starts on the owner's colour (the tag's effective colour, inherited included) with `iconColourOn` text. Each colour has a Reset, shown only while it differs: background → the owner's colour, text → readable on the background; while the text has the readable colour it follows a change of background.
- **The word's SVG** (`src/icons/wordSvg.ts`) is a pure function of its settings, so two devices making the same word write the same text and therefore one image row: no canvas measuring. The text is sized from built-in advance widths (`fontMetrics.ts`: Helvetica/Arial, Times, Arial Narrow, regular and bold, measured once; 600 for mono; estimates outside ASCII) so its box fits inside a circle of radius 108 (font size at most 140), and `textLength` with `lengthAdjust="spacingAndGlyphs"` pins the drawn width to that estimate — a device whose look-alike font is wider squeezes rather than overflows. All numbers are whole pixels; colours are normalised `#rrggbb`; the text is escaped. The SVG is written exactly as the cleaner serialises it, so cleaning it changes nothing (tested in jsdom, checked in Chromium); saving still runs the cleaner over it but stores the generated text, so another browser's serialiser cannot make a second row. `source` is `wordSource(settings)`, and `ImagesRepository.put` stores any `source` as JSON with sorted keys (`jsonObjectToCanonicalNullableColumn`).
- **Image tab:** a file (`accept="image/*,.svg"`) → `prepareUpload` (`src/icons/upload.ts`), with the cleaner and the encoder passed in.
  - **SVG** (by type or `.svg` name): over 1 MB refused unread; cleaned by `src/icons/svgClean.ts` — DOMPurify's SVG profile plus `<use>`, no `script` / `foreignObject`; hooks drop any `href` / `xlink:href` that is not `#…` or an embedded raster `data:image/…` (`<use>`: `#…` only), replace a `url(…)` leaving the picture with `none` in attributes, `style` and `<style>`, drop `@import`, and drop CSS holding a backslash (an escape could spell `url(`). The root must be a single `<svg>` ("This file is not an SVG image."); comments and namespace declarations are removed and `XMLSerializer` writes well-formed XML. A missing viewBox comes from a plain width/height; with neither, the file is refused. Width/height stored from the viewBox. Over 100 KB after cleaning: a warning ("Every device syncs this picture…") and "Use it anyway"; over 1 MB: refused.
  - **Raster:** `src/icons/rasterEncode.ts` decodes with `createImageBitmap` (a GIF's first frame), draws it on a transparent square canvas fitted within 256 × 256 (`rasterLayout`, never enlarged), and encodes `image/webp` at 0.9. Safari answers with PNG, so the blob's type decides: `image/png` is now allowed by the `images.media_type` CHECK, the types and `imageDataUrl` (`src/icons/dataUrl.ts`). The 100 KB / 1 MB rule applies to the encoded size too. Not decodable → "This file is not an image this browser can read."; another non-image type → "This file is not an image."
  - DOMPurify (`svgClean` chunk, 32 KB / 12 KB gzip) loads when the Text or Image tab opens.
- **Not done / limits:** a true network-offline run of the Emoji tab passed once on a fresh preview origin, but Playwright's offline emulation later failed fetches the service worker should have answered, so offline is shown by the precache list (`dist/sw.js`) more than by a browser run. An upload's cleaned text depends on the browser's serialiser, so the same SVG uploaded in two different browsers could make two rows (words do not have this problem).

---

## As built (MTKR-286): the looks in use

2026-12-13. Pavel asked that every colour picker also show the colours already used across the app, and every icon selector the logos already used, "so I won't have to reupload Revolut logo every time" (MTKR-286). Stories TAGS-04.12 to TAGS-04.14, ACCT-04.6.

- **In use** (`LooksRepository`, `src/db/repositories/LooksRepository.ts`, `getLooksRepository()`): the own colour or icon of a live tag, account, account group, budget or budget group, archived ones included. A deleted row (a merged tag included) does not count, nor a NULL colour or icon (inherited or derived). Colours are compared in lower case and only `#rrggbb` ones are offered (what `<input type="color">` takes); a picture counts when its icon reads as an image icon (`iconFromColumn`) and its `images` row is there and live, so a picture not synced yet is not offered. Each comes with the names of its users. Read with one query each time a picker opens, so a look saved or synced since is there; a failed read offers only the picker's own choices (`src/components/looksInUse.ts`).
- **Colours:** `ColourPicker.vue`, the one colour picker (the `LookFields` of every look, and the Text tab's text and background colours), shows the presets, then the colours in use that are not presets (most used first, then by code, titled "#7b2ff7, used by Revolut"), then the custom colour. A colour in use is selected on its own swatch, so the custom swatch shows only a colour that is neither.
- **Pictures:** the Image tab starts with "Pictures in use" (uploads and words alike, most used first, then oldest first, titled "Used by Revolut", the current icon's picture selected); picking one sets the icon and closes, storing nothing. Words are listed too because a word is a picture (§2); picking one makes the icon that image, which reopens on the Text tab.
- **Not done here:** deleting a picture nothing uses, which Pavel asked for in the same ticket. Images sync and a delete wins a merge, so a picture deleted on one device while another device started using it offline would turn that icon into the default one; MTKR-296 settled it (below).

## As built (MTKR-296): deleting a picture nothing uses

2026-12-15. Pavel: "If a logo is not used, it can be freely deleted" (MTKR-286), and on how a delete meets another device's use: "Device B should verify if there are truly no entities use that deleted image – and if there are some that use it, then do not apply the deletion. Device A will see that the image is still being used, and restore the deleted image. [...] I don't want to bother the user with the technicalities, so no prompts about image deletions on the user's side, please." (MTKR-296). Stories TAGS-04.15 to TAGS-04.21; TAGS-04.10 retired.

- **Not in use** (`LooksRepository.picturesNotInUse`): a stored, live picture that no live tag, account, account group, budget or budget group names as its icon (`NAMED_IMAGES_SQL` in `src/db/lookOwners.ts`, which also holds the owners' query `LooksRepository` reads the looks in use from). The icon is read from its JSON as stored, so an image icon of a shape this app does not know (a newer app's) still keeps its picture.
- **The Image tab** lists them after "Pictures in use", oldest first, each with a Delete button under it, except the icon being chosen (which the dialog behind holds even before it is saved). Picking one sets the icon; Delete deletes it at once, with no question, and reads both lists again. Instead of a question, "Picture deleted" with Undo shows in the tab for 10 s (`UndoToast`, as after a tag merge, without the Ctrl+Z key, which is the dialog's): Undo brings the picture back (`ImagesRepository.restore`, stamped now, nothing checked: at worst a picture nothing uses). Only the last delete is offered, and the offer ends with the dialog (TAGS-04.20).
- **The delete** (`ImagesRepository.deleteUnused`) is a soft delete in one statement that also checks no live owner names the picture, so a use saved since the list was read keeps it. `put` revives a deleted picture (its id is its content, so a new row cannot be made), stamped now, and the sync takes it to the other devices.
- **Sync:** after every merge, `repairImages` (`src/sync/repairImages.ts`, in `mergeDatabases` after `repairAccounts`, so an owner those repairs brought back counts) restores every deleted picture a live owner names, whatever each side had: a device deletes only an unused picture, so any use is one the deleting device did not have. It is restored from its tombstone, stamped one millisecond after its delete (`restoreStamp`), so every device writes the same row, and reported nowhere. A conflict on an `images` row is settled as usual (delete wins) and not reported either (`RECOMPUTED_TABLES`): two copies differ only in being deleted, which the repair decides again. Scenarios: docs/scenarios/2026-05-22-database-sync-scenarios.md, "Tag repairs".
- **On this device:** a deleted owner is no use, so its picture may be deleted; when the owner comes back (a deleted tag restored on the Tags page, `TagsRepository.restore`, or a tag merge undone, `undoMerge`), the same transaction brings back every deleted picture a live owner names, stamped now (`reviveImagesInUse`, TAGS-04.19). And every write that saves an owner's icon (creating or changing a tag, its dialog's save, an account, an account group, a budget, a budget group) brings back the picture it names in the same transaction (`reviveIconPicture`, TAGS-04.21): a dialog may hold a picture as an unsaved pick while another tab deletes it, and on one device no sync runs the repair.
