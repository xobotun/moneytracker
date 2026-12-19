import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { LineChoice, StagedFile, StagedLine } from '../../types'
import { keyMoneyLover } from '../keys'
import { supersede } from '../supersede'
import { eur, mlFile, mlLine, mlStaged } from './mlFixtures'

// MLOVER-01.3: a newer export staged beside older ones. Every value is made up.

const F1 = asUuid('0194a000-0000-7000-8000-0000000000c1')
const F2 = asUuid('0194a000-0000-7000-8000-0000000000c2')
const F3 = asUuid('0194a000-0000-7000-8000-0000000000c3')
const MAIN = asShortId('mlAcctMain01') // the app account Main card is answered with
const OLD = new Date('2026-11-01T09:00:00.000Z')
const NEW = new Date('2026-11-20T09:00:00.000Z')

const file = (id: UUID, added_at: Date, over: Partial<StagedFile> = {}) =>
  mlFile({ id, added_at, ...over })

interface Over {
  account?: string
  day?: string
  cents?: number
  note?: string
  position: number
}
function line(f: UUID, o: Over, choice: LineChoice | null = null): StagedLine {
  const account = o.account ?? 'Main card'
  const day = o.day ?? '2026-11-04'
  const cents = o.cents ?? -380
  const note = o.note ?? 'Coffee'
  return mlStaged(
    f,
    mlLine({
      position: o.position,
      date: day,
      product: account,
      text: note,
      amount: eur(cents),
      raw: {
        ID: String(o.position),
        Note: note,
        Amount: (cents / 100).toFixed(2),
        Category: 'Cafes',
        Account: account,
        Currency: 'EUR',
        Date: day,
        Event: '',
        'Exclude Report': 'False',
      },
    }),
    choice,
  )
}

/** The same two accounts' rows in an export: a coffee and a bus ticket on Main card, a snack in Wallet. */
const rows = (f: UUID, pos = 1): StagedLine[] => [
  line(f, { position: pos, note: 'Coffee' }),
  line(f, { position: pos + 1, note: 'Bus', cents: -250, day: '2026-11-05' }),
  line(f, { position: pos + 2, account: 'Wallet', note: 'Snack', cents: -300 }),
]

const ASK: LineChoice = { ml: { note: 'moneylover' } }
const KEEP: LineChoice = { ml: { category: true } }

describe('supersede', () => {
  it('MLOVER-01.3 a newer export of the same accounts removes the older lines and moves each choice to the same row', () => {
    const o = rows(F1)
    o[0] = { ...o[0]!, choice: ASK }
    o[2] = { ...o[2]!, choice: KEEP }
    const n = rows(F2)

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    expect(out.remove).toEqual(o.map((l) => l.ref))
    expect(out.carry).toEqual([
      { ref: n[0]!.ref, choice: ASK },
      { ref: n[2]!.ref, choice: KEEP },
    ])
    expect(out.dropFiles).toEqual([F1])
  })

  it('MLOVER-01.3 a partial newer export removes only the lines of its accounts', () => {
    const o = rows(F1)
    const n = [line(F2, { position: 1, account: 'Wallet', note: 'Snack', cents: -300 })]

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    expect(out.remove).toEqual([o[2]!.ref])
    expect(out.dropFiles).toEqual([]) // Main card's lines stay
  })

  it('MLOVER-01.3 an older export left with no line, never imported, is dropped', () => {
    const out = supersede(
      [{ file: file(F1, OLD, { left_lines: [] }), lines: rows(F1) }],
      { file: file(F2, NEW), lines: rows(F2) },
    )
    expect(out.dropFiles).toEqual([F1])
  })

  it('MLOVER-01.3 an older export an Import read stays on the device, with its lines removed', () => {
    const o = rows(F1)
    const out = supersede(
      [{ file: file(F1, OLD, { left_lines: [asUuid('0194a000-0000-7000-8000-0000000000d1')] }), lines: o }],
      { file: file(F2, NEW), lines: rows(F2) },
    )
    expect(out.remove.length).toBe(3)
    expect(out.dropFiles).toEqual([])
  })

  it('MLOVER-01.3 exports of accounts in common with none stay as they are', () => {
    const his = rows(F1)
    const hers = [
      line(F2, { position: 1, account: 'Her card', note: 'Tea' }),
      line(F2, { position: 2, account: 'Her purse', note: 'Fruit', cents: -150 }),
    ]

    const out = supersede([{ file: file(F1, OLD), lines: his }], { file: file(F2, NEW), lines: hers })

    expect(out).toEqual({ remove: [], carry: [], dropFiles: [] })
  })

  it('MLOVER-01.3 a choice on a row edited in the newer export (its note changed) is carried by order', () => {
    const o = [line(F1, { position: 1, note: 'Coffee' }, ASK)]
    const n = [line(F2, { position: 1, note: 'Coffee with milk' })]

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    expect(out.carry).toEqual([{ ref: n[0]!.ref, choice: ASK }])
  })

  it('MLOVER-01.3 a choice on a row deleted in the newer export is dropped with its line', () => {
    const o = [
      line(F1, { position: 1, note: 'Coffee' }, ASK),
      line(F1, { position: 2, note: 'Bus', cents: -250, day: '2026-11-05' }, KEEP),
    ]
    const n = [line(F2, { position: 1, note: 'Coffee' })]

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    expect(out.remove).toEqual(o.map((l) => l.ref))
    expect(out.carry).toEqual([{ ref: n[0]!.ref, choice: ASK }])
  })

  it('MLOVER-01.3 twin rows pair by content, so a choice stays on its own twin', () => {
    const o = [
      line(F1, { position: 1, note: 'Tea' }),
      line(F1, { position: 2, note: 'Coffee' }, ASK),
    ]
    // The newer export lists the twins in the other order: content, not place, pairs them.
    const n = [line(F2, { position: 1, note: 'Coffee' }), line(F2, { position: 2, note: 'Tea' })]

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    expect(out.carry).toEqual([{ ref: n[0]!.ref, choice: ASK }])
  })

  it('MLOVER-01.3 both twins edited: a choice goes to the newer line with its id (content order), not to the one in its place in the file', () => {
    const o = [
      line(F1, { position: 1, note: 'Coffee a' }, ASK),
      line(F1, { position: 2, note: 'Coffee b' }, KEEP),
    ]
    // Both edited, their new notes in the other order than the file's.
    const n = [line(F2, { position: 1, note: 'Tea z' }), line(F2, { position: 2, note: 'Tea y' })]
    const keyed = (lines: StagedLine[]) =>
      keyMoneyLover(
        lines.map((l) => ({
          ref: l.ref,
          account_id: MAIN,
          line: l.line,
          file_order: l.line.position,
        })),
        [],
      ).keyed
    const idOf = (lines: StagedLine[], ref: string) => keyed(lines).get(ref)!.id

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    // "Coffee a" is occurrence 1 in its export, "Tea y" in the newer one.
    expect(out.carry).toEqual([
      { ref: n[1]!.ref, choice: ASK },
      { ref: n[0]!.ref, choice: KEEP },
    ])
    for (const { ref, choice } of out.carry) {
      const from = o.find((l) => l.choice === choice)!
      expect(idOf(n, ref)).toBe(idOf(o, from.ref))
    }
  })

  it('MLOVER-01.3 a line of an ignored account carries its choice too, and the newest older export wins', () => {
    const a = [line(F1, { position: 1 }, ASK)]
    const b = [line(F3, { position: 1 }, KEEP)]
    const n = [line(F2, { position: 1 })]

    const out = supersede(
      [
        { file: file(F3, new Date('2026-11-10T09:00:00.000Z')), lines: b },
        { file: file(F1, OLD), lines: a },
      ],
      { file: file(F2, NEW), lines: n },
    )

    expect(out.carry).toEqual([{ ref: n[0]!.ref, choice: KEEP }])
    expect(out.dropFiles.sort()).toEqual([F1, F3].sort())
  })

  it('MLOVER-01.3 an export staged later than the newer one is not older', () => {
    const later = [line(F1, { position: 1 }, ASK)]
    const out = supersede(
      [{ file: file(F1, new Date('2026-12-01T09:00:00.000Z')), lines: later }],
      { file: file(F2, NEW), lines: rows(F2) },
    )
    expect(out).toEqual({ remove: [], carry: [], dropFiles: [] })
  })

  it('MLOVER-01.3 a choice the newer line already holds is never overwritten by a carried one', () => {
    const o = [line(F1, { position: 1 }, ASK)]
    const n = [line(F2, { position: 1 }, KEEP)]

    const out = supersede([{ file: file(F1, OLD), lines: o }], { file: file(F2, NEW), lines: n })

    expect(out.carry).toEqual([])
    expect(out.remove).toEqual([o[0]!.ref])
  })
})
