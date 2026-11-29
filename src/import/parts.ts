import type { UUID } from '../db/uuid'
import type { ParsedLine, PartKey, PartView } from './types'

/** What the account question shows of a part before it is answered (design §11.2). */
export type PartShape = Omit<PartView, 'answer' | 'answer_source' | 'ranked'>

/** The part a line belongs to: source, product, currency and pocket (`PartKey`). */
export function partKeyOf(line: ParsedLine): PartKey {
  return `${line.source}|${line.product}|${line.currency}|${line.pocket ?? ''}`
}

/** The parts of one file in the order their first line appears, each with its line count. */
export function partsOf(fileId: UUID, lines: readonly ParsedLine[]): PartShape[] {
  const parts = new Map<PartKey, PartShape>()
  for (const line of lines) {
    const key = partKeyOf(line)
    const part = parts.get(key)
    if (part) part.lines += 1
    else
      parts.set(key, {
        file_id: fileId,
        key,
        product: line.product,
        currency: line.currency,
        pocket: line.pocket,
        lines: 1,
      })
  }
  return [...parts.values()]
}

/**
 * Whether a part is the lines of a pocket product that name no pocket: its
 * product has pockets in the same file and this part names none. Those lines are
 * decided one by one (design §11.3), not asked as an account. A part of a
 * product with no pocket at all (Current) is an ordinary account question.
 * A savings statement's lines always name their pocket, so it has no such part.
 */
export function isLineByLine(part: PartShape, all: readonly PartShape[]): boolean {
  return (
    part.pocket === null &&
    all.some((p) => p !== part && p.product === part.product && p.pocket !== null)
  )
}
