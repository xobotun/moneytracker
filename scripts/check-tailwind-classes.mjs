// A check for Tailwind classes the build defines no CSS for (run by `npm run gate`
// after the build). Tailwind only emits a utility it can resolve: a typo, or a
// name from another theme (`border-surface-200` when no such colour exists), is
// not an error anywhere, the element just loses its style.
//
// It reads the class tokens of `src/**/*.vue` (static `class="…"` attributes and
// the plain string literals inside `:class` bindings), keeps those that look like
// Tailwind utilities, and looks for each one as a class selector in
// `dist/assets/*.css`. Tokens that no CSS defines are reported, unless they are
// in `scripts/tailwind-allowlist.txt` (one token per line, a `# comment` per
// entry). Exit 1 on any unlisted token; also on an allowlist entry that has
// since gained CSS or no longer appears in the sources, so the list stays true.
//
// Not covered, by design: classes built from variables or templates, and the
// PrimeVue component classes (`p-button`, `p-datatable-…`), which are not Tailwind.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

// Utility families. A token is checked when its base (after the variants) is one
// of the bare words, or starts with one of these prefixes followed by `-`.
const BARE = new Set([
  'flex', 'grid', 'block', 'inline', 'inline-block', 'inline-flex', 'inline-grid', 'hidden', 'contents',
  'truncate', 'relative', 'absolute', 'fixed', 'sticky', 'static', 'italic', 'underline', 'uppercase',
  'lowercase', 'capitalize', 'border', 'rounded', 'shadow', 'transition', 'grow', 'shrink', 'container',
  'sr-only', 'resize', 'visible', 'invisible', 'ring', 'outline', 'blur', 'filter',
])
const PREFIXES = [
  'bg', 'text', 'border', 'p', 'px', 'py', 'pt', 'pr', 'pb', 'pl', 'ps', 'pe', 'm', 'mx', 'my', 'mt', 'mr',
  'mb', 'ml', 'ms', 'me', 'gap', 'gap-x', 'gap-y', 'w', 'h', 'size', 'min-w', 'max-w', 'min-h', 'max-h', 'flex',
  'grid', 'col', 'row', 'rounded', 'shadow', 'font', 'leading', 'tracking', 'opacity', 'z', 'top', 'left',
  'right', 'bottom', 'inset', 'space-x', 'space-y', 'divide', 'ring', 'outline', 'items', 'justify', 'self',
  'place', 'overflow', 'object', 'cursor', 'select', 'pointer-events', 'transition', 'duration', 'ease',
  'order', 'basis', 'grow', 'shrink', 'fill', 'stroke', 'underline', 'line-clamp', 'whitespace', 'break',
  'aspect', 'translate', 'rotate', 'scale', 'animate', 'list', 'decoration', 'from', 'via', 'to', 'columns',
]
// PrimeVue's `p-…` component classes (p-button, p-dialog-header): a Tailwind `p-` is
// followed by a number, `px`, or a bracket, never by a word.
const PRIME_LIKE = /^-?p-[a-z]{2,}/

/**
 * The base of a token: variants and the important marks off. Null when not checked.
 * @param {string} token
 * @returns {string | null}
 */
function utilityOf(token) {
  const parts = splitVariants(token)
  let base = parts[parts.length - 1].replace(/^!/, '').replace(/!$/, '').replace(/^-/, '')
  if (base === '' || /[{}$()\\]/.test(token.replace(/\[[^\]]*\]/g, ''))) return null
  if (BARE.has(base)) return base
  if (PRIME_LIKE.test(base) && !/^p[xytrblse]?-(px|\d|\[)/.test(base)) return null
  for (const prefix of PREFIXES) {
    if (base.startsWith(prefix + '-') && base.length > prefix.length + 1) return base
  }
  return null
}

/**
 * Split on `:` outside square brackets: `md:hover:bg-[a:b]` gives three parts.
 * @param {string} token
 * @returns {string[]}
 */
function splitVariants(token) {
  const parts = []
  let depth = 0
  let current = ''
  for (const ch of token) {
    if (ch === '[') depth++
    if (ch === ']') depth--
    if (ch === ':' && depth === 0) {
      parts.push(current)
      current = ''
    } else current += ch
  }
  parts.push(current)
  return parts
}

/**
 * @param {string} dir
 * @param {string} ext
 * @param {string[]} [out]
 * @returns {string[]}
 */
function walk(dir, ext, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name === 'node_modules' || name === '__tests__') continue
    if (statSync(path).isDirectory()) walk(path, ext, out)
    else if (name.endsWith(ext)) out.push(path)
  }
  return out
}

/**
 * Every class selector the built CSS has, unescaped (`.md\:flex` gives `md:flex`).
 * @param {string} css
 */
function definedClasses(css) {
  const set = new Set()
  const selector = /\.((?:\\[0-9a-fA-F]{1,6} ?|\\.|[\w-])+)/g
  for (const match of css.matchAll(selector)) {
    const unescaped = match[1]
      .replace(/\\([0-9a-fA-F]{1,6}) ?/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/\\(.)/g, '$1')
    set.add(unescaped)
  }
  return set
}

/**
 * The class tokens of a .vue file, with the first line each is on. Only the
 * template part is read (a `<style>` block's `class=` text is not a class).
 * @param {string} source
 * @returns {Map<string, number>}
 */
function tokensOf(source) {
  const found = new Map()
  /** @param {number} index */
  const lineAt = (index) => source.slice(0, index).split("\n").length
  /**
   * @param {string} text
   * @param {number} index
   */
  const add = (text, index) => {
    for (const token of text.split(/\s+/)) {
      if (token && !found.has(token)) found.set(token, lineAt(index))
    }
  }
  const template = source.replace(/<style[\s\S]*?<\/style>/g, (m) => ' '.repeat(m.length))
  // Static: class="a b" (or single-quoted). Not `:class`, `v-bind:class`, `-class` (pt props).
  for (const m of template.matchAll(/(?<![:\w-])class\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    const text = m[1] ?? m[2]
    if (/\{\{/.test(text)) continue
    add(text, m.index ?? 0)
  }
  // Bound: :class="…" / v-bind:class="…": plain string literals inside the expression.
  for (const m of template.matchAll(/(?::|v-bind:)class\s*=\s*"([^"]*)"/g)) {
    const expr = m[1]
    // A literal next to a comparison (`part === 'to-come'`) is a value, not a class list.
    /** @param {RegExpMatchArray} lit */
    const compared = (lit) =>
      /[=!]==?\s*$/.test(expr.slice(0, lit.index ?? 0)) || /^'\s*[=!]==?/.test(expr.slice((lit.index ?? 0) + lit[0].length - 1))
    for (const lit of expr.matchAll(/'([^'$\\{}]*)'/g)) if (!compared(lit)) add(lit[1], m.index ?? 0)
    for (const lit of expr.matchAll(/`([^`$\\{}]*)`/g)) add(lit[1], m.index ?? 0)
  }
  return found
}

/** @param {string} path */
function readAllowlist(path) {
  const entries = new Map()
  if (!existsSync(path)) return entries
  const lines = readFileSync(path, 'utf8').split('\n')
  lines.forEach((line, i) => {
    const text = line.replace(/#.*$/, '').trim()
    if (text) entries.set(text, i + 1)
  })
  return entries
}

function main() {
  const assets = join(root, 'dist', 'assets')
  if (!existsSync(assets)) {
    console.error('classes: dist/assets not found; run `npm run build` first')
    return 2
  }
  const cssFiles = readdirSync(assets).filter((n) => n.endsWith('.css'))
  if (cssFiles.length === 0) {
    console.error('classes: no CSS in dist/assets')
    return 2
  }
  const defined = definedClasses(cssFiles.map((n) => readFileSync(join(assets, n), 'utf8')).join('\n'))
  if (!defined.has('flex') && !defined.has('hidden')) {
    console.error('classes: the built CSS has no Tailwind utilities at all (is Tailwind running?)')
    return 2
  }

  const allowPath = join(root, 'scripts', 'tailwind-allowlist.txt')
  const allow = readAllowlist(allowPath)

  /** @type {Map<string, string[]>} token -> where */
  const missing = new Map()
  const seenInSources = new Set()
  let checked = 0
  for (const file of walk(join(root, 'src'), '.vue')) {
    const tokens = tokensOf(readFileSync(file, 'utf8'))
    for (const [token, line] of tokens) {
      seenInSources.add(token)
      if (!utilityOf(token)) continue
      checked++
      if (defined.has(token)) continue
      const where = `${relative(root, file)}:${line}`
      const places = missing.get(token) ?? []
      places.push(where)
      missing.set(token, places)
    }
  }

  const unlisted = [...missing].filter(([token]) => !allow.has(token))
  const stale = [...allow].filter(([token]) => !missing.has(token))

  for (const [token, wheres] of unlisted) {
    console.log(`undefined class ${token}  (${wheres.slice(0, 3).join(', ')}${wheres.length > 3 ? `, +${wheres.length - 3}` : ''})`)
  }
  for (const [token, line] of stale) {
    const why = seenInSources.has(token) ? 'now has CSS' : 'no longer appears in src'
    console.log(`allowlist entry ${token} (scripts/tailwind-allowlist.txt:${line}) ${why}: remove it`)
  }
  const bad = unlisted.length + stale.length
  console.log(
    `classes: ${checked} tailwind-like tokens checked, ${missing.size} without CSS (${missing.size - unlisted.length} allowed), ${stale.length} stale allowlist entries` +
      (bad ? ': FAILED' : ': ok'),
  )
  return bad ? 1 : 0
}

process.exit(main())
