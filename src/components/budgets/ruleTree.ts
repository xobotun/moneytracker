import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'

// The rule editor's edits (design §10.4), as pure functions over the rule
// tree: each returns a new tree and leaves the one given as it was. The root
// is an `all` block ("Count transactions that match all of:"); a stored root
// that is not a block (a lone tag, Any transaction) or is a negated one is
// read as an `all` block around it, so an edit never loses it.

/** Where a node sits: the child indexes from the root, outermost first ([] is the root). */
export type RulePath = readonly number[]

/**
 * How deep the editor lets blocks nest: the root is depth 1, so a block may
 * hold blocks down to depth 4. Deeper stored trees still show and edit.
 */
export const MAX_DEPTH = 4

/** An `all of` or `any of` block. */
export type RuleBlock = Extract<RuleNode, { type: 'all' | 'any' }>

export function isBlock(node: RuleNode): node is RuleBlock {
  return node.type === 'all' || node.type === 'any'
}

/** The rule as the editor shows its root: a block that is not negated. */
export function rootBlock(rule: RuleNode): RuleBlock {
  if (isBlock(rule) && !rule.negated) return rule
  if (rule.type === 'everything') return ANY_TRANSACTION as RuleBlock
  return { type: 'all', negated: false, children: [rule] }
}

/** The node at `path` (the root, read as `rootBlock`, for []); null when the path leads nowhere. */
export function nodeAt(root: RuleNode, path: RulePath): RuleNode | null {
  let node: RuleNode = rootBlock(root)
  for (const index of path) {
    if (!isBlock(node)) return null
    const child: RuleNode | undefined = node.children[index]
    if (child === undefined) return null
    node = child
  }
  return node
}

/** Whether the block at `block` may hold another block: the new one would sit at most MAX_DEPTH deep. */
export function canNest(block: RulePath): boolean {
  return block.length + 2 <= MAX_DEPTH
}

/** The tree with the block at `block` replaced by `change(block)`; the tree as it was when `block` is no block. */
function withBlock(root: RuleNode, block: RulePath, change: (b: RuleBlock) => RuleBlock): RuleNode {
  const rebuild = (node: RuleBlock, rest: RulePath): RuleBlock | null => {
    if (rest.length === 0) return change(node)
    const [index, ...deeper] = rest
    const child = node.children[index!]
    if (child === undefined || !isBlock(child)) return null
    const next = rebuild(child, deeper)
    return next === null
      ? null
      : { ...node, children: node.children.map((c, i) => (i === index ? next : c)) }
  }
  return rebuild(rootBlock(root), block) ?? root
}

/** `children` with `node` added: in place of a lone Any transaction, else last. */
function added(children: readonly RuleNode[], node: RuleNode): RuleNode[] {
  return children.length === 1 && children[0]!.type === 'everything' ? [node] : [...children, node]
}

/** Adds the condition `node` to the block at `block`; the first one replaces a lone Any transaction. */
export function addCondition(root: RuleNode, block: RulePath, node: RuleNode): RuleNode {
  return withBlock(root, block, (b) => ({ ...b, children: added(b.children, node) }))
}

/**
 * Adds an empty block to the block at `block`: "any of" inside "all of",
 * "all of" inside "any of". Like a condition, it replaces a lone Any transaction.
 */
export function addBlock(root: RuleNode, block: RulePath): RuleNode {
  return withBlock(root, block, (b) => ({
    ...b,
    children: added(b.children, {
      type: b.type === 'all' ? 'any' : 'all',
      negated: false,
      children: [],
    }),
  }))
}

/** Removes the node at `path`; a root left empty becomes Any transaction (a block inside stays, empty). */
export function removeAt(root: RuleNode, path: RulePath): RuleNode {
  if (path.length === 0 || nodeAt(root, path) === null) return root
  const index = path[path.length - 1]!
  const result = withBlock(root, path.slice(0, -1), (b) => ({
    ...b,
    children: b.children.filter((_, i) => i !== index),
  }))
  return path.length === 1 && isBlock(result) && result.children.length === 0
    ? ANY_TRANSACTION
    : result
}

/** Turns "not" on or off for the node at `path` (not for Any transaction, which has none, nor the root). */
export function toggleNot(root: RuleNode, path: RulePath): RuleNode {
  if (path.length === 0) return root
  const node = nodeAt(root, path)
  if (node === null || node.type === 'everything') return root
  const index = path[path.length - 1]!
  return withBlock(root, path.slice(0, -1), (b) => ({
    ...b,
    children: b.children.map((c, i) => (i === index ? { ...node, negated: !node.negated } : c)),
  }))
}

/** The refusal of a rule with an empty block (the budget form's and the salary rule's). */
export const EMPTY_BLOCK = 'This block is empty: add a condition or remove it.'

/**
 * The paths of the blocks that hold no condition (a block just added, or emptied by Remove), in
 * tree order. An empty block counts nothing, so a save is refused until it has one or is removed.
 * The root is no such block: a root with nothing in it is Any transaction.
 */
export function emptyBlocks(rule: RuleNode): RulePath[] {
  const found: RulePath[] = []
  const walk = (node: RuleNode, path: RulePath) => {
    if (!isBlock(node)) return
    if (node.children.length === 0 && path.length > 0) found.push(path)
    node.children.forEach((child, i) => walk(child, [...path, i]))
  }
  walk(rule, [])
  return found
}
