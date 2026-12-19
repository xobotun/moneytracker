// A newer MoneyLover export staged beside older ones (MLOVER-01.3; moneylover design §4, "The
// newest export wins, per MoneyLover account"). Pure: it names what the staging transaction
// removes, which choices move to the newer export's lines, and which files leave the device.

import type { UUID } from '../../db/uuid'
import type { LineChoice, StagedFile, StagedLine } from '../types'
import { compareMlLines, mlContent, mlLineKey, pairByContent } from './keys'

export interface Supersede {
  remove: string[] // refs of older exports' lines of the accounts the newer one holds
  carry: { ref: string; choice: LineChoice }[] // each choice moved to the newer export's same line
  dropFiles: UUID[] // older exports left with no line that no Import read
}

type Export = { file: StagedFile; lines: readonly StagedLine[] }

/** Lines pair by MoneyLover account, currency, date and amount: the key of a line, per account. */
const groupOf = (l: StagedLine): string => JSON.stringify([l.line.product, mlLineKey(l.line)])

/** Each line's place in its key group, as `keyMoneyLover` orders rows (`compareMlLines`). */
function ranks(lines: readonly StagedLine[]): Map<StagedLine, number> {
  const sorted = [...lines].sort((a, b) => compareMlLines(a.line, b.line))
  return new Map(sorted.map((l, i) => [l, i]))
}

/**
 * MLOVER-01.3: pairs each older line of an account the newer export holds with the newer line of
 * the same account, currency, date and amount (content first, then order: `pairByContent`, each
 * side in the order `keyMoneyLover` numbers rows, `compareMlLines`). It needs no app account, so
 * a line of an ignored account carries its choice too. An older line no
 * newer line pairs with (its row was deleted in MoneyLover) is removed with its choice dropped.
 * "Older" is an earlier `added_at`; an older export is dropped only when this removed lines of it
 * and none is left, and no Import read it (`left_lines` empty).
 */
export function supersede(older: readonly Export[], newer: Export): Supersede {
  const accounts = new Set(newer.lines.map((l) => l.line.product))
  const newerGroups = new Map<string, StagedLine[]>()
  for (const l of newer.lines) {
    const g = groupOf(l)
    const list = newerGroups.get(g)
    if (list) list.push(l)
    else newerGroups.set(g, [l])
  }

  const remove: string[] = []
  const carried = new Map<string, LineChoice>() // newer ref → choice; a later export's wins; never over a choice the newer line holds
  const dropFiles: UUID[] = []

  const ordered = older
    .filter((o) => o.file.id !== newer.file.id && o.file.added_at < newer.file.added_at)
    .sort((a, b) => a.file.added_at.getTime() - b.file.added_at.getTime())
  for (const { file, lines } of ordered) {
    const held = lines.filter((l) => accounts.has(l.line.product))
    if (held.length === 0) continue
    const olderGroups = new Map<string, StagedLine[]>()
    for (const l of held) {
      const g = groupOf(l)
      const list = olderGroups.get(g)
      if (list) list.push(l)
      else olderGroups.set(g, [l])
    }
    for (const [group, mine] of olderGroups) {
      // Both sides in the keying's order (content, then file position), so an edited twin's
      // choice goes to the newer line with its id, never to its twin by file position (m5).
      const theirs = newerGroups.get(group) ?? []
      const rankA = ranks(mine)
      const rankB = ranks(theirs)
      const { pairs } = pairByContent(
        mine,
        theirs,
        (l) => mlContent(l.line.raw),
        (l) => mlContent(l.line.raw),
        (l) => rankA.get(l)!,
        (l) => rankB.get(l)!,
      )
      for (const [from, to] of pairs) if (from.choice !== null && to.choice === null) carried.set(to.ref, from.choice)
    }
    remove.push(...held.map((l) => l.ref))
    if (held.length === lines.length && (file.left_lines ?? []).length === 0) dropFiles.push(file.id)
  }

  return { remove, carry: [...carried].map(([ref, choice]) => ({ ref, choice })), dropFiles }
}
