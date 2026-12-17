---
name: manager-context-handover
description: "Check context usage with ~/.claude/scripts/ctx-usage.sh <session-id>, never by hunch; managers hand over only once it is over 90 %"
metadata:
  node_type: memory
  type: feedback
  originSessionId: a04e1175-bc0d-468e-805c-be8f06deb9cf
  modified: 2026-12-16T08:26:26.242Z
---

No session can see its own context usage directly. Check it with `~/.claude/scripts/ctx-usage.sh <session-id>` (it prints e.g. `ctx 42% (418k/1M) session a04e1175 model claude-opus-5-5`, the same number as Pavel's status line). Your session id is the folder before `/scratchpad` in your scratchpad path (`/private/tmp/claude-501/<project>/<session-id>/scratchpad`); with no argument the script takes the newest transcript of the current folder's project. It reads only token counts from the transcript, never content. Window size: 1M for claude-opus-5*/claude-fable*, else 200k (a guess for sonnet/haiku); override with `CTX_WINDOW=<tokens>`.

Reading markers (script rebuilt 2026-12-09; checked on real sessions): the ctx line ends with `as of HH:MM (N min ago)` (local time of the transcript record it came from, so an old figure shows as old). A second line `unreliable: <reason>; read again after your next normal turn` appears when the reading is over 100 %, when the last record included an advisor call, or when it moved more than 30 points since the previous reading (a compaction or clear also does that). The 152 % cause: a record with an advisor call sums its iterations, the reviewer model's own context included; the script now takes the last `message` iteration, so the figure shown is the main model's last call, and the line still says unreliable with the raw figure. Do not act on an `unreliable` line; run it again after an ordinary turn. Managers keep running waves until it shows **over 90 %**, keeping the ledger and a handover snapshot current at wave boundaries as cheap insurance. (Earlier the line was about 80 %, Pavel's rule for `budget-import-manager-*`; on 2026-12-16 general-manager-2026-12-14 handed over at 87 % and Pavel said: "You are at 87%. Consider handing stuff over when you are over 90%.") Never decide by a hunch: run the script before any handover or "context is getting full" decision.

Plan usage: `ctx-usage.sh --plan` (also the last line of the ctx output) reads the status line's cache; a figure older than 10 minutes prints `plan usage stale (N min old, ...)` instead of the numbers (change with `--max-age <min>` or `CTX_PLAN_MAX_AGE`). A stale line means no session redrew the status line lately, so do not treat it as a reading; the cache only updates while a status line is being drawn. I did not find the cause of the 82 %-after-reset reading; the stale marker and the jump flag are the guards.

Per-task usage: `ctx-usage.sh --tasks <session-id>` prints one line per subagent (description, model, fresh input, cache read, cache created, output, calls, first and last time, sorted by output) and totals per model; each API message counted once. It does not include advisor-call tokens.

**Why:** on 2026-12-01 budget-import-manager-2 wrote a final handover at the wave-6 boundary, guessing from the number of long agent reports that it was near the limit. Pavel: "You have 40% context usage, not 80%." He then had an agent build the script from his status line (`~/.claude/statusline-command.sh`, which reads `context_window.*` from Claude Code's stdin JSON) and asked: "add as a memory for you and other agents that they should use that script to check the context usage, not to go on a hunch."

**How to apply:** in any session, before saying the context is nearly full or handing over, run the script and quote its line. Pairs with [[delegate-mechanical-edits]].
