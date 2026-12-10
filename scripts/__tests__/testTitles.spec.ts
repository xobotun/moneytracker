// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { idsAtStart, listSpecFiles, readSpec } from '../stories/testTitles.mjs'

const PREFIXES = new Set(['ACCT', 'TZ'])
const read = (source: string) => readSpec(source, 'a.spec.ts', PREFIXES)

describe('testTitles', () => {
  it('reads it, test, it.each and test.each with their describe chain', () => {
    const r = read(`
describe('outer', () => {
  describe('inner', () => {
    it('one', () => {})
    test('two', () => {})
    it.each([1, 2])('three %s', () => {})
    test.each([[1]])('four', () => {})
  })
  it('five', () => {})
})
describe.each([1])('each describe %s', () => {
  it('six', () => {})
})
describe.skip('skipped', () => {
  it('seven', () => {})
})
it('eight', () => {})
`)
    expect(r.parseErrors).toEqual([])
    expect(r.dynamic).toEqual([])
    expect(r.tests.map((t) => [t.kind, t.title, t.describe])).toEqual([
      ['it', 'one', ['outer', 'inner']],
      ['test', 'two', ['outer', 'inner']],
      ['it', 'three %s', ['outer', 'inner']],
      ['test', 'four', ['outer', 'inner']],
      ['it', 'five', ['outer']],
      ['it', 'six', ['each describe %s']],
      ['it', 'seven', ['skipped']],
      ['it', 'eight', []],
    ])
    expect(r.tests[0]?.line).toBe(4)
  })

  it('reads skip, only, todo and fails as modifiers', () => {
    const r = read(`
it.skip('a', () => {})
it.only('b', () => {})
it.todo('c')
it.fails('d', () => {})
it('e', () => {})
`)
    expect(r.tests.map((t) => [t.title, t.modifiers])).toEqual([
      ['a', ['skip']],
      ['b', ['only']],
      ['c', ['todo']],
      ['d', ['fails']],
      ['e', []],
    ])
  })

  it('reads a template-literal title', () => {
    const r = read('it(`ACCT-04.2 plain`, () => {})\nit(`TZ-01.1 with ${"x"} inside`, () => {})')
    expect(r.tests.map((t) => t.title)).toEqual(['ACCT-04.2 plain', 'TZ-01.1 with ${"x"} inside'])
    expect(r.tests.map((t) => t.ids)).toEqual([['ACCT-04.2'], ['TZ-01.1']])
    expect(r.dynamic).toEqual([])
  })

  it('reports a dynamic title', () => {
    const r = read(`const name = 'x'\nit(name, () => {})\nit('ok', () => {})\nit.each([1])(name + 'y', () => {})`)
    expect(r.dynamic).toEqual([2, 4])
    expect(r.tests.map((t) => t.title)).toEqual(['ok'])
    const d = read(`describe(name, () => { it('in', () => {}) })`)
    expect(d.tests[0]?.describe).toEqual(['<expr>'])
  })

  it('reads only IDs at the very start', () => {
    expect(idsAtStart('UTC-12 offset', PREFIXES)).toEqual([])
    expect(idsAtStart('ACCT-04.2 ACCT-07.1 refuses', PREFIXES)).toEqual(['ACCT-04.2', 'ACCT-07.1'])
    expect(idsAtStart('refuses ACCT-04.2', PREFIXES)).toEqual([])
    expect(idsAtStart('TZ-4.7 refuses', PREFIXES)).toEqual([])
    expect(idsAtStart('ACCT-04.2', PREFIXES)).toEqual(['ACCT-04.2'])
    expect(idsAtStart('ACCT-04.2: refuses', PREFIXES)).toEqual([])
    expect(idsAtStart('ACCT-04.2 and ACCT-07.1', PREFIXES)).toEqual(['ACCT-04.2'])
    expect(idsAtStart('NOPE-01.1 refuses', PREFIXES)).toEqual([])
  })

  it("gives each describe's hooks with their text", () => {
    const r = read(`
beforeAll(() => { top() })
describe('d', () => {
  beforeEach(() => { one() })
  afterEach(() => {
    two()
  })
  describe('e', () => {
    beforeAll(() => { three() })
    it('t', () => {})
  })
})
`)
    expect(r.hooks.map((h) => [h.name, h.describe, h.text, h.startLine, h.endLine])).toEqual([
      ['beforeAll', [], 'beforeAll(() => { top() })', 2, 2],
      ['beforeEach', ['d'], 'beforeEach(() => { one() })', 4, 4],
      ['afterEach', ['d'], 'afterEach(() => {\n    two()\n  })', 5, 7],
      ['beforeAll', ['d', 'e'], 'beforeAll(() => { three() })', 9, 9],
    ])
  })

  it('the text of it.each includes its table', () => {
    const r = read(`it.each([\n  [1, 2],\n  [3, 4],\n])('sum %s', (a, b) => {\n  expect(a + b).toBeTruthy()\n})`)
    expect(r.tests).toHaveLength(1)
    const t = r.tests[0]!
    expect(t.text.startsWith('it.each([')).toBe(true)
    expect(t.text).toContain('[3, 4]')
    expect(t.startLine).toBe(1)
    expect(t.endLine).toBe(6)
  })

  it('textWithoutTitle blanks the title only', () => {
    const source = `it('ACCT-04.2 refuses', () => {\n  expect('ACCT-04.2 refuses').toBe(1)\n})`
    const t = read(source).tests[0]!
    expect(t.textWithoutTitle).toBe(`it('', () => {\n  expect('ACCT-04.2 refuses').toBe(1)\n})`)
    expect(source.slice(t.titleStart, t.titleEnd)).toBe(`'ACCT-04.2 refuses'`)
    const e = read(`it.each([1])('title %s', () => {})`).tests[0]!
    expect(e.textWithoutTitle).toBe(`it.each([1])('', () => {})`)
  })

  it('names a file that does not parse', () => {
    const r = read(`it('a', () => {\n`)
    expect(r.parseErrors.length).toBeGreaterThan(0)
    expect(r.parseErrors[0]).toMatch(/^a\.spec\.ts:\d+: /)
  })

  it('reads describe.only, describe.skip.each and a non-literal describe title into the chain', () => {
    const r = read(`
describe.only('focused', () => {
  it('a', () => {})
})
describe.skip.each([1])('skipped each %s', () => {
  it('b', () => {})
})
const name = 'x'
describe(name, () => {
  it('c', () => {})
})
`)
    expect(r.parseErrors).toEqual([])
    expect(r.tests.map((t) => [t.title, t.describe])).toEqual([
      ['a', ['focused']],
      ['b', ['skipped each %s']],
      ['c', ['<expr>']],
    ])
  })

  it('reads it.skipIf, it.runIf and a tagged-template it.each once each', () => {
    const r = read(
      "it.skipIf(true)('a', () => {})\nit.runIf(true)('b', () => {})\nit.each`\n  x | y\n  ${1} | ${2}\n`('c', () => {})\nit.each([1])('d', () => {})",
    )
    expect(r.parseErrors).toEqual([])
    expect(r.dynamic).toEqual([])
    expect(r.tests.map((t) => t.title)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('reads the IDs of an it.todo and of a skipped test', () => {
    const r = read(`it.todo('ACCT-04.2 not yet')\nit.skip('TZ-01.1 ACCT-04.3 later', () => {})`)
    expect(r.tests.map((t) => t.ids)).toEqual([['ACCT-04.2'], ['TZ-01.1', 'ACCT-04.3']])
  })

  it('reads IDs of several digits and stops at a token that is no ID', () => {
    const p = new Set(['ACCT'])
    expect(idsAtStart('ACCT-12.34 refuses', p)).toEqual(['ACCT-12.34'])
    expect(idsAtStart('ACCT-04.2 and ACCT-04.3', p)).toEqual(['ACCT-04.2'])
    expect(idsAtStart('ACCT-04.2', p)).toEqual(['ACCT-04.2'])
    expect(idsAtStart('ACCT-04.2: refuses', p)).toEqual([])
    expect(idsAtStart('', p)).toEqual([])
  })

  it('lists spec files under src, scripts and e2e, and skips node_modules, dist and .claude', () => {
    const root = mkdtempSync(join(tmpdir(), 'specs-'))
    try {
      for (const f of [
        'src/a.spec.ts',
        'src/deep/b.spec.ts',
        'scripts/c.spec.ts',
        'e2e/d.spec.ts',
        'src/node_modules/x/e.spec.ts',
        'src/dist/f.spec.ts',
        'src/.claude/g.spec.ts',
        'src/h.ts',
        'other/i.spec.ts',
      ]) {
        mkdirSync(dirname(join(root, f)), { recursive: true })
        writeFileSync(join(root, f), '')
      }
      expect(listSpecFiles(root)).toEqual([
        'e2e/d.spec.ts',
        'scripts/c.spec.ts',
        'src/a.spec.ts',
        'src/deep/b.spec.ts',
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('gives each test the headers of its describes: callee, modifiers, and arguments besides title and callback', () => {
    const src = `describe('a', () => {
  describe.skip('b', () => {
    it('one', () => {})
  })
  describe.skipIf(x)('c', () => {
    it('two', () => {})
  })
  describe.each([[1], [2]])('d %i', () => {
    it('three', () => {})
  })
  describe('e', { timeout: 10 }, () => {
    it('four', () => {})
  })
})
it('five', () => {})
`
    const r = readSpec(src, 'x.spec.ts', new Set())
    expect(r.tests.map((t) => [t.title, t.describe, t.headers])).toEqual([
      ['one', ['a', 'b'], ['describe', 'describe.skip']],
      ['two', ['a', 'c'], ['describe', 'describe.skipIf(x)']],
      ['three', ['a', 'd %i'], ['describe', 'describe.each([[1], [2]])']],
      ['four', ['a', 'e'], ['describe', 'describe({ timeout: 10 })']],
      ['five', [], []],
    ])
  })

  it("lists only files: a folder named like a spec file (Playwright's screenshots) is none", () => {
    const root = mkdtempSync(join(tmpdir(), 'specs-'))
    try {
      for (const f of [
        'e2e/looks.spec.ts',
        'e2e/__screenshots__/darwin/phone/looks.spec.ts/accounts.png',
        'e2e/__screenshots__/darwin/pc/looks.spec.ts/accounts.png',
        'src/odd.spec.ts/inner.spec.ts',
      ]) {
        mkdirSync(dirname(join(root, f)), { recursive: true })
        writeFileSync(join(root, f), '')
      }
      expect(listSpecFiles(root)).toEqual(['e2e/looks.spec.ts', 'src/odd.spec.ts/inner.spec.ts'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
