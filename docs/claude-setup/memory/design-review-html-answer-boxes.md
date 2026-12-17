---
name: design-review-html-answer-boxes
description: Pavel reviews designs on an HTML artifact page with saved answer boxes per question and per call; read them back with ArtifactData
metadata:
  node_type: memory
  type: feedback
  originSessionId: d20980da-3fe7-471a-b226-36c4e4e8bfed
  modified: 2026-12-10T13:36:11.944Z
---

For a design review, Pavel reads an HTML companion published as an artifact, not the .md ("I should be answering to the .md, but .html is easier to read"). He asked for answer boxes under each question and a comment box under each "call to check", saved in the artifact's shared database (`db` capability), so his answers survive reloads and Claude reads them back with `ArtifactData list` (budgets design, 2026-11-12/14: collection `answers`, ids `q1`… and `call-<slug>`).

**Why:** he answers faster on the page, in his own time, than in question rounds in the terminal, and wanted the answers to persist.

**How to apply:** for a design with many calls or questions, publish the companion page with quick-pick buttons plus a text box per question and a comment box per call, ids set from content (not position). Keep the .md as the source of truth. Each review round with new questions gets a new page holding only the new ones; never append them to a page he has answered. Pavel, 2026-12-09: "Next time, please publish a new artifact. It also takes me cognitive effort to understand what was already covered, and what are the new topics in there." Delegating the page build to an agent worked well. Once the page is published, open it for him in the browser (`Artifact` action `open` with its URL) as well as naming it in one line. Pavel, 2026-12-10: "Next time please open it in the browser for me, lest I lose it under the subagents and shells." Pairs with [[write-standalone-sentences]] and [[questions-prefilled-playback-in-preview]].

**What every such page needs (Pavel, import review, 2026-11-29):**
- Group the calls by the screen or step they belong to, and open each group with what that screen or step is: a screenshot or the mockup frame plus a sentence. "This 'account question' set of questions is written as if I already know what it has. I do not. … add screenshots or a description at the start of the group so I'll know what I need to decide on."
- Give each call examples: one that matches the rule and one that doesn't. "please add a memory to add in the future some examples to the questions, some that match, and some that don't." Calls he answered "I need an example, cannot infer the rule from the abstract wording" were the abstract ones (ranking rules, specificity).
- Three picks, not two: OK / Change / Need more context. "Add a new button to the html 'Your call: [OK] [Change] [Provide more context]'".
- Plain words, not legal ones: "Maybe your language is too judical and formal?"
- He trusts calls labelled "sensible" without reading every detail ("I trust you on these, if they are marked 'sensible'"), so the label must be honest.
