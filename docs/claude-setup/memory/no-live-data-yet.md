---
name: no-live-data-yet
description: "moneytracker has no live data yet (2026-11-29) — existing migrations may still be edited in place; don't infer \"real data\" from Pavel tracking money in the app"
metadata:
  node_type: memory
  type: project
  originSessionId: 875c3c80-6afa-4e6e-b3a9-99d7052161ee
  modified: 2026-12-15T13:07:33.409Z
---

As of 2026-11-29 nothing is live: existing migrations may be edited in place (CLAUDE.md's development clause), with a reset of local IndexedDB, the Playwright browser's `moneytracker` database and any test remote afterwards. Pavel, 2026-11-29: "A correction on DB migrations: since there is nothing live yet, we can change the existing migrations, that's not a problem yet."

Confirmed again 2026-12-11 (stories build part 2, while a budget-history format change was being planned): "Also, there's no live app yet, modify migrations in-place." So a stored-format change needs no compatibility path for old app versions or old rows beyond what tests and fixtures need.

Confirmed again 2026-12-15, while he was importing his real bank statements (MTKR-291 calls page, on what to do with rows already in "To sort"): "There is no real database anywhere yet. Just remove "To Sort" creation from the code, no need for migrations." On 2026-12-14 the import's analysis and the handover had treated his staged import as real data, and MTKR-312 built an "open this line again" path for old staged edits because of it: importing real statements does not make the database live either.

**Why:** in the import design round 1, Claude (on an advisor's suggestion) inferred from "I keep tracking finances both in this app, and in another one" that the app held real data, and wrote "new migrations only, never edit 001–008" into the design and plans; Pavel had to correct it.
**How to apply:** follow CLAUDE.md's migration clause until Pavel says data is live; never derive "live data" from how he describes his use. Ask if a change hinges on it.
