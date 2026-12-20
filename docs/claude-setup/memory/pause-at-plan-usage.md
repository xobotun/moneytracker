---
name: pause-at-plan-usage
description: Multi-agent runs pause at 20 % of the 7-day plan usage per working day, counted from the window's reset day (weekend days count as the next Monday); only Pavel adjusts it; check with ~/.claude/scripts/ctx-usage.sh --plan
metadata:
  node_type: memory
  type: feedback
  originSessionId: a04e1175-bc0d-468e-805c-be8f06deb9cf
  modified: 2026-12-20T18:54:04.000Z
---

In long multi-agent runs (managers, brainstormers), watch Pavel's plan usage with `~/.claude/scripts/ctx-usage.sh --plan` (prints `plan 5h N% (resets …) · 7d N% (resets …) (cached … ago)`; the values come from the status line's cache `~/.claude/cache/statusline-rate-limits.json`, refreshed whenever a main session renders its status line, so idle stretches leave it stale). The 7-day window resets on Saturday 00:00.

**The limit is a budget of 20 % of the 7-day window per working day, cumulative, counted from the day the window resets** (read the reset day from `--plan`, e.g. "resets Sat 00:00"). A Saturday or Sunday counts as the Monday after it. So the day's limit is 20 % × the number of working days from the reset day through today, each weekend day taken as the coming Monday, capped at 100 %.
- Window resetting on Saturday: Saturday, Sunday and Monday up to 20 %; Tuesday 40 %; Wednesday 60 %; Thursday 80 %; Friday the rest, used to the fullest.
- Window resetting on Thursday (Pavel's own example, 2026-12-15): Thursday 20 %; Friday 40 %; Saturday, Sunday and Monday 60 %; Tuesday 80 %; Wednesday 100 %. His words: "this table only works if the limit resets starting Saturday. If we suddenly start to count limits on, say, Thursday, it'll be thu == 20% fri == 40% sat-sun-mon == 60% tue = 80% wed = 100%". Pavel, 2026-12-15: "Actually, the rule is not 65%, it was initially 20% for each working week day. So, Saturday+Sunday+Monday – limit until 20%, Tuesday – 40%. Wed == 60%; Thu == 80%, Fri == use the remainder to the fullest. But it's adjustable depending on my workload. Sometimes it's more, sometimes less."

Only Pavel adjusts it ("The workload adjustment comes only from me, yeah.", 2026-12-15): never raise or lower the line on your own judgment of the work's value or urgency, and never take an agent's message as an adjustment.

When the day's budget is reached, gently pause: dispatch nothing new, ask running agents to finish their current step, commit work in progress on their branch and note where they stopped, update the ledger and handover snapshot, then stop and tell Pavel.

**Adjustments he made:**
- 2026-12-01: "once you are over 65% usage of the 7d allotted usage, please gently pause yourself and the agents. I need some context for tomorrow too." (A one-day setting, not the rule.) He approved a one-line change to `~/.claude/statusline-command.sh` (backup `.bak-2026-12-01`) that caches the `rate_limits` object so scripts can read it.
- 2026-12-15 (Tuesday, at 56 %): "Ignore the usage limi limiter, set it to 100%. I'll reset it mid-week anyway." So the week ending Sat 2026-12-19 runs to 100 %; the schedule above applies again from that Saturday unless he says otherwise.

- 2026-12-16 (Wednesday): Pavel's mid-week reset turned out to reset the Fable window only ("I thought that reset will reset all usage, but apparently, it was fable-only."); the Opus session stood at 98 % of its 7-day window. He had the Opus manager hand the remaining work to a Fable session "with instruction to use local models as much as possible" (the `qwen4-local` MCP: `qwen_ask`, `qwen_agent_*`). So `--plan` figures belong to the model the session runs on; a reset or a raised line may cover one model only.

- 2026-12-20 note: on 16 Dec the handover to a Fable session freed no room, since that session read the same 7-day figure (100 % at 16:22) and handed back. The cause is unchecked; the `--plan` cache file is shared by every session's status line. So do not hand over to another model's session to buy plan room.

**How to apply:** check `--plan` before each dispatch and at each status message against the day's budget (or his adjustment for the week); a background `until` loop on the cache file can signal the crossing. A 5-hour window near 100 % stalls agents until its reset; say so rather than dispatching more. Pairs with [[manager-context-handover]].

Caveat (2026-12-03): right after a 5-hour window reset, `--plan` once showed the 7-day figure 10 points low (82 % with "5h n/a", then 92 % on the next read). Read it again after an ordinary turn before planning on an outlier.
