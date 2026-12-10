// Format check of the user-story catalogue `docs/stories/` (contract: docs/stories/README.md,
// "Areas", "A file", "Rules for writing"). The gate's `stories` step.
//
//   node scripts/check-stories.mjs [file] [--dir <stories folder>] [--readme <README path>]
//
// Every `*.md` in the folder except README.md is read (so IDs are unique across the catalogue and
// cross-references can be resolved); with a `file` only that file's problems are reported.
// Errors fail the run (exit 1), warnings do not. Checked per file:
// - it is in README's areas table and its `Prefix:` header matches; `Prefix:`, `Mined:`, `Sources:` exist;
// - story headings `## <PREFIX>-<NN> <title>`: two digits, unique, the file's prefix;
// - rule lines `- **<PREFIX>-<NN>.<n>** (<level>) [marker] text`: the NN is the story they sit under,
//   IDs unique across the catalogue, marker `[gap]`, `[conflict]`, `[known defect]` (with a `  Defect:` line after Source, or `Defect:` in it) or `[retired YYYY-MM-DD: why]`;
// - each rule is followed by `  Example:` and then `  Source:` (two-space indent);
// - the end sections `## Decided, not built yet`, `## Declined or undecided`, `## Gaps and conflicts`,
//   `## Boundary notes`, in this order, and
//   the gaps list naming exactly the rules marked `[gap]`, `[conflict]` or `[known defect]`;
// - (warning) an ID naming a known prefix but no existing story or rule.

import { existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LEVELS, parseCatalogueFiles, readAreasFile } from './stories/catalogue.mjs'

/**
 * @param {string[]} argv
 * @returns {{ dir: string, readme: string, file: string | null }}
 */
function parseArgs(argv) {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
  let dir = join(root, 'docs', 'stories')
  /** @type {string | null} */
  let readme = null
  /** @type {string | null} */
  let file = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? ''
    if (arg === '--dir') dir = resolve(argv[++i] ?? '')
    else if (arg === '--readme') readme = resolve(argv[++i] ?? '')
    else file = resolve(arg)
  }
  return { dir, readme: readme ?? join(dir, 'README.md'), file }
}

function main() {
  const { dir, readme, file } = parseArgs(process.argv.slice(2))
  const areas = readAreasFile(readme)
  const parsed = existsSync(dir) ? parseCatalogueFiles(dir, areas) : []
  if (parsed.length === 0) {
    console.log(`No story files in ${dir}.`)
    return 0
  }

  const shown = file ? parsed.filter((p) => p.name === basename(file)) : parsed
  if (file && shown.length === 0) {
    console.log(`error: ${file} is not a story file of ${dir}`)
    return 1
  }
  let errors = 0
  let warnings = 0
  for (const p of shown)
    for (const pr of p.problems.sort((a, b) => a.line - b.line)) {
      console.log(`${pr.file}:${pr.line}: ${pr.level === 'warning' ? 'warning: ' : ''}${pr.message}`)
      if (pr.level === 'error') errors++
      else warnings++
    }
  const total = { stories: 0, rules: 0, gap: 0, conflict: 0, defect: 0, retired: 0 }
  for (const p of shown) {
    const count = (/** @type {string} */ m) => p.rules.filter((r) => r.marker === m).length
    const perLevel = LEVELS.map((l) => `${l} ${p.rules.filter((r) => r.level === l).length}`).join(', ')
    console.log(
      `${p.name}: ${p.stories.size} stories, ${p.rules.length} rules (${perLevel}), ` +
        `${count('gap')} gaps, ${count('conflict')} conflicts, ${count('known defect')} known defects, ${count('retired')} retired`,
    )
    total.stories += p.stories.size
    total.rules += p.rules.length
    total.gap += count('gap')
    total.conflict += count('conflict')
    total.defect += count('known defect')
    total.retired += count('retired')
  }
  console.log(
    `total: ${shown.length} files, ${total.stories} stories, ${total.rules} rules, ${total.gap} gaps, ` +
      `${total.conflict} conflicts, ${total.defect} known defects, ${total.retired} retired; ${errors} errors, ${warnings} warnings`,
  )
  return errors > 0 ? 1 : 0
}

process.exitCode = main()
