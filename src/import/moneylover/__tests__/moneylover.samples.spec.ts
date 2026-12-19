import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { ImportLine } from '@/db/types'
import { revolutCsv } from '../../revolutCsv'
import { revolutPdf } from '../../revolutPdf'
import { revolutSavings } from '../../revolutSavings'
import { textMatch } from '../../textMatch'
import type { ParsedLine } from '../../types'
import { keyMoneyLover, mlContent, mlLineAt, mlLineKey, type MlKeyed, type MlKeyInput } from '../keys'
import { moneyloverCsv } from '../reader'
import { mlRecorded } from './mlFixtures'

// A local-only check of the MoneyLover reader and keys over Pavel's real export(s). Run it with
// `npm run test:samples` (docs: CLAUDE.md, Commands); it is excluded from `test:unit` and CI, and
// every suite is skipped when the folder is absent or holds no MoneyLover export.
//
// PRIVACY: an export holds notes, categories, account names, dates and amounts. Nothing below
// prints, logs or quotes a value from it: every assertion compares a count with 0 or states a
// boolean, so a failure shows no value. No count from the files is written into this spec.
// Files are found by format (`moneyloverCsv.recognises`), never by name.

const DIR = process.env.MT_SAMPLES_DIR ?? join(process.cwd(), 'report-samples')
const present = existsSync(DIR)

interface Sample {
  text: string
  mtime: number
  name: string // never printed
}

/** Every `.csv` of the folder as text, found synchronously so the suites can skip themselves. */
function csvFiles(): Sample[] {
  if (!present) return []
  return readdirSync(DIR)
    .filter((f) => f.toLowerCase().endsWith('.csv'))
    .sort()
    .map((name) => ({
      name,
      text: new TextDecoder('utf-8').decode(readFileSync(join(DIR, name))),
      mtime: statSync(join(DIR, name)).mtimeMs,
    }))
}

const csvs = csvFiles()
const file = (s: Sample) => ({ name: s.name, bytes: new ArrayBuffer(0) })
const exports_ = csvs
  .filter((s) => moneyloverCsv.recognises(file(s), s.text, null))
  .sort((a, b) => a.mtime - b.mtime)

interface Read {
  lines: ParsedLine[]
  note: string | null
}

/** Reads one export; only the error's class is ever shown, since its message may quote a row. */
async function readExport(s: Sample, n: number): Promise<Read> {
  try {
    const read = await moneyloverCsv.read(file(s), s.text, null)
    return { lines: read.lines, note: read.note }
  } catch (e) {
    throw new Error(`reading MoneyLover export number ${n} threw a ${e instanceof Error ? e.constructor.name : typeof e}`)
  }
}

/** One invented app account per MoneyLover account name, the same across exports. */
function accountIds(reads: readonly Read[]): Map<string, ShortId> {
  const ids = new Map<string, ShortId>()
  for (const r of reads)
    for (const l of r.lines)
      if (!ids.has(l.product)) ids.set(l.product, asShortId(`sampleAcct${String(ids.size).padStart(2, '0')}`))
  return ids
}

const inputsOf = (r: Read, ids: Map<string, ShortId>, tag: string): MlKeyInput[] =>
  r.lines.map((line) => ({
    ref: `${tag}:${line.position}`,
    account_id: ids.get(line.product)!,
    line,
    file_order: line.position,
  }))

/** The lines a first import of `keyed` would have recorded, one live `imported` line each. */
function recordedFrom(inputs: readonly MlKeyInput[], keyed: ReadonlyMap<string, MlKeyed>): ImportLine[] {
  return inputs.map((input) => {
    const k = keyed.get(input.ref)!
    return mlRecorded({
      id: k.id,
      account: input.account_id,
      date: input.line.date!,
      line_key: k.line_key,
      occurrence: k.occurrence,
      raw: { ...input.line.raw },
      text_match: textMatch(input.line.text),
      line_at_utc: k.line_at,
    })
  })
}

describe.skipIf(!present || exports_.length === 0)('the real MoneyLover export', () => {
  const reads: Read[] = []
  let ids: Map<string, ShortId>

  beforeAll(async () => {
    for (const [i, s] of exports_.entries()) reads.push(await readExport(s, i + 1))
    ids = accountIds(reads)
  })

  it('MLOVER-01.2 every MoneyLover export reads with no unread row', () => {
    expect(reads.filter((r) => r.note !== null).length).toBe(0)
    expect(reads.filter((r) => r.lines.length === 0).length).toBe(0)
  })

  it('MLOVER-01.1 no MoneyLover export is read by a Revolut reader, and no Revolut file by moneyloverCsv', () => {
    const revolut = [revolutCsv, revolutPdf, revolutSavings]
    const byRevolut = (s: Sample) => revolut.some((r) => r.recognises(file(s), s.text, null))
    expect(exports_.filter(byRevolut).length).toBe(0)
    expect(csvs.filter((s) => byRevolut(s) && moneyloverCsv.recognises(file(s), s.text, null)).length).toBe(0)
  })

  it('MLOVER-04.3 per export, the transfer rows share a category per side, the two sides differ, and some rows are adjustments', () => {
    const verdicts = reads.map((r) => {
      const side = (prefix: string) =>
        new Set(
          r.lines
            .filter((l) => l.text.trim().toLowerCase().startsWith(prefix))
            .map((l) => l.ml!.category),
        )
      const send = side('send to ')
      const receive = side('received from ')
      return {
        sendShareOne: send.size === 1,
        receiveShareOne: receive.size === 1,
        differ: send.size === 1 && receive.size === 1 && [...send][0] !== [...receive][0],
        someAdjust: r.lines.some((l) => l.ml!.adjustment),
      }
    })
    expect(verdicts.filter((v) => !v.sendShareOne).length).toBe(0)
    expect(verdicts.filter((v) => !v.receiveShareOne).length).toBe(0)
    expect(verdicts.filter((v) => !v.differ).length).toBe(0)
    expect(verdicts.filter((v) => !v.someAdjust).length).toBe(0)
  })

  it('MLOVER-03.1 two reads of one export give the same keys and line_ats', async () => {
    let differing = 0
    for (const [i, s] of exports_.entries()) {
      const again = await readExport(s, i + 1)
      const key = (r: Read) =>
        keyMoneyLover(inputsOf(r, ids, 'f'), []).keyed
      const a = key(reads[i]!)
      const b = key(again)
      for (const [ref, k] of a) {
        const o = b.get(ref)
        if (!o || o.id !== k.id || o.line_key !== k.line_key || o.occurrence !== k.occurrence) differing += 1
      }
      const instants = (r: Read) => r.lines.map((l) => mlLineAt(l).getTime())
      if (instants(reads[i]!).some((t, j) => t !== instants(again)[j])) differing += 1
      if (a.size !== b.size) differing += 1
    }
    expect(differing).toBe(0)
  })

  it('MLOVER-03.3 an export imported and read again pairs every row and leaves no line unpaired', () => {
    let unpairedRows = 0
    let unpairedLines = 0
    for (const r of reads) {
      const inputs = inputsOf(r, ids, 'f')
      const first = keyMoneyLover(inputs, [])
      const again = keyMoneyLover(inputs, recordedFrom(inputs, first.keyed))
      unpairedRows += [...again.keyed.values()].filter((k) => k.paired === null).length
      unpairedLines += again.unpaired.length
    }
    expect(unpairedRows).toBe(0)
    expect(unpairedLines).toBe(0)
  })

  it.skipIf(exports_.length < 2)(
    'MLOVER-03.2 with two exports, no newer row equal in content to an older row of its key goes unpaired',
    () => {
      let violations = 0
      for (let i = 0; i < reads.length; i++) {
        for (let j = i + 1; j < reads.length; j++) {
          const olderInputs = inputsOf(reads[i]!, ids, 'o')
          const recorded = recordedFrom(olderInputs, keyMoneyLover(olderInputs, []).keyed)
          const newerInputs = inputsOf(reads[j]!, ids, 'n')
          const keys = keyMoneyLover(newerInputs, recorded)
          const group = (account: ShortId, key: string, content: string) => JSON.stringify([account, key, content])
          const olderCount = new Map<string, number>()
          for (const l of recorded) {
            const g = group(l.account_id, l.line_key, mlContent(l.raw))
            olderCount.set(g, (olderCount.get(g) ?? 0) + 1)
          }
          const newerCount = new Map<string, number>()
          const byContent = new Map<string, number>()
          for (const input of newerInputs) {
            const g = group(input.account_id, mlLineKey(input.line), mlContent(input.line.raw))
            newerCount.set(g, (newerCount.get(g) ?? 0) + 1)
            if (keys.keyed.get(input.ref)!.paired === 'content') byContent.set(g, (byContent.get(g) ?? 0) + 1)
          }
          for (const [g, n] of newerCount) {
            const want = Math.min(n, olderCount.get(g) ?? 0)
            if ((byContent.get(g) ?? 0) < want) violations += 1
          }
        }
      }
      expect(violations).toBe(0)
    },
  )
})
