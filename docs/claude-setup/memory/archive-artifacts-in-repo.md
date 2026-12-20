---
name: archive-artifacts-in-repo
description: "Every moneytracker artifact (page, files, db answers) is also committed to docs/artifacts/; docs and YouTrack link the repo copy"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 301ae90d-fac8-4c8c-adbd-7a4dfeb2e374
  modified: 2026-12-20T18:54:04.000Z
---

When an artifact is published for moneytracker (review pages, calls pages, design reviews, retros), also commit a copy into the repo under `docs/artifacts/<date>-<slug>/`: the page, its published files, and its database's answers as JSON in `db/`. Add it to the index `docs/artifacts/README.md`. Docs and YouTrack descriptions link the repo copy (GitHub blob URL), with the claude.ai URL beside it. Refresh the copy once its answers are in. Never commit an artifact holding real statement values (see [[import-report-samples]]): every image and every `db/` answer is vetted for them by an agent other than the archiver before the archive commit (2026-12-20 pipeline retro: the archiver checked only a sample of screenshots, and a separate pass over all 72 found a real card's last four digits).

**Why:** Pavel, 2026-12-13: "I expect the git repo to surivive longer than Claude artifacts. I don't know the retention time for those, and git is back-up-able."

**How to apply:** after publishing an artifact, and again after reading its answers back, save it into `docs/artifacts/` in the same branch as the work it belongs to. Related: [[design-review-html-answer-boxes]].
