---
name: youtrack-mcp
description: "YouTrack MCP (<your-youtrack-host>/mcp) is set up at local scope in moneytracker; its token is in the macOS Keychain (service youtrack-mcp), read by a headersHelper"
metadata:
  node_type: memory
  type: reference
  originSessionId: cf57947c-185f-4330-87d3-24223bcb288c
  modified: 2026-12-12T07:56:05.687Z
---

YouTrack instance: https://<your-youtrack-host>, MCP endpoint `/mcp` (streamable HTTP). Added 2026-12-12 as server `youtrack` at local scope for `~/work/playground/moneytracker` (in `~/.claude.json`, not committed).

Auth: a permanent token in the macOS login Keychain, generic password with service `youtrack-mcp`, account `<keychain-account>`. The config holds no token: its `headersHelper` runs `printf '{"Authorization":"Bearer %s"}' "$(/usr/bin/security find-generic-password -a <keychain-account> -s youtrack-mcp -w)"`. To rotate: `security add-generic-password -U -a <keychain-account> -s youtrack-mcp -w` in Pavel's own terminal. Never print the token.

Pavel handed the token over in a plain file and asked for it to be deleted once not needed (2026-12-12): don't leave a token in a file; move it to the Keychain and delete the file.

OAuth was tried first and does not work as configured: the instance's Hub reports `client_id_metadata_document_supported: false` and no registration endpoint, so Claude Code fails with "does not support dynamic client registration" unless CIMD is turned on in YouTrack (Administration → Access Management → OAuth Clients).

To add it to another playground repo: run `claude mcp add-json --scope local youtrack '{"type":"http","url":"https://<your-youtrack-host>/mcp","headersHelper":"<the command above>"}'` from that repo (local scope is per folder; `~/work`'s local servers do not show up in playground sessions).

What the MCP cannot do, and the REST way (token from the Keychain into a mode-600 header file in a fresh temp dir, `curl -H @file`, file removed after; never echo it):
- **Create a tag:** `POST /api/tags` with `{"name": "..."}`. `manage_issue_tags` only applies existing tags. `pre-youtrack` (id 10-2) was made this way on 2026-12-12.
- **Delete an issue:** `DELETE /api/issues/<ID>`. It cannot be undone.
- **Rewrite a long description byte-exactly:** `POST /api/issues/<ID>` with `{"description": ...}`. This is safer than having a model retype the text through `update_issue`.
- **Dump every issue in a few requests:** `GET /api/issues?query=project: MTKR&$top=200&$skip=N&fields=idReadable,summary,description,tags(name),parent(issues(idReadable)),customFields(name,value(name))`.

Project MTKR fields (2026-12-12): State (Backlog / Ready For Claude / Ready For Human / In Progress / Done; Pavel, 2026-12-12: "'Ready For Claude' means it is ready for implementation and 'Ready For Human' means it is something I must do, or make a decision"; Backlog is the unsorted pile he looks through, and a card may stay there), Priority, and Type (Bug, Cosmetics, Exception, Feature, Task, Usability Problem, Performance Problem, Epic), which Pavel added after the migration. A new Type field gave every issue Type Bug by default. Epics are parent issues named "Epic: …" with Type Epic. The backlog moved here from TASKS.md and REQUIREMENTS.md on 2026-12-12; CLAUDE.md's Workflow section says how to file work.
