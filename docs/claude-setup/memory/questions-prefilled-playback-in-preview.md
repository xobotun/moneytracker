---
name: questions-prefilled-playback-in-preview
description: Ask the user via AskUserQuestion with pre-filled options (slow typer); keep the built-in typing box (no previews, no fake "type my own" option); text before the call is not seen
metadata:
  node_type: memory
  type: feedback
  originSessionId: 4e40d564-b201-47b2-a418-a15cd7e42f72
  modified: 2026-11-28T10:55:14.100Z
---

Ask questions through AskUserQuestion with pre-filled answer options, not open free-text questions — the user said (2026-10-28) "I'm not exactly a fast typer". This overrides the brainstorming skill's "open questions first" default for this user.

Text written in the same message before an AskUserQuestion call is not visible to the user: the question UI covers it (a brainstorming playback was missed that way on 2026-10-28). So a playback goes either in a plain message with no question call after it, or, kept short, in an option's `preview`.

A question **with previews** shows no free-text box. A literal "I'll type my own" option there does not help: picking it gives no box to type in (Pavel, 2026-11-28: "Had weird 'I'll type my own' – but with no way to type anything"). A question **without previews** has the built-in typing option, and Pavel uses it ("Had the correct way to type my own entry, and I did so. Please try to use this answer option."). Long previews get truncated (2026-11-28, a ~40-line playback: "Too long message got truncated").

**Why:** typing long answers is slow for the user; a summary they never saw cannot be confirmed; he wants to be able to answer in his own words.
**How to apply:** default to questions without previews (1–4 questions, 2–4 concrete options each), so the built-in typing box is there; never add a fake "I'll type my own" option. Use previews only for short visual sketches (about 10–15 lines) where comparing layouts matters. Put longer playbacks in a plain message ending the turn. Pairs with [[proceed-and-let-user-flag]].
