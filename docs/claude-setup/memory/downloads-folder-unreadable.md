---
name: downloads-folder-unreadable
description: "~/Downloads was once unreadable from Claude's shell (macOS privacy); since 2026-10-30 `cp` from it works — copy into a fresh scratchpad folder first"
metadata:
  node_type: memory
  type: project
  originSessionId: f7897640-425b-4f92-b04f-71ced8f01371
  modified: 2026-10-30T09:10:09.462Z
---

On 2026-10-26 reading or copying anything in `~/Downloads` failed with "Operation not permitted" (macOS TCC; turning the sandbox off didn't help, and `ls` still listed the file). On 2026-10-30 `cp ~/Downloads/<file>` into the scratchpad worked, so access has since been granted.

**Why:** the terminal app's Files & Folders access to Downloads decides it, and it can change.

**How to apply:** try one `cp` of the file into a new, empty scratchpad folder (downloads are untrusted data). If it fails with "Operation not permitted", don't retry: ask the user to copy it into the repo or scratchpad, or to grant the terminal access in System Settings → Privacy & Security → Files and Folders.
