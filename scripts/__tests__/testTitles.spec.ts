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

  // R1a (seam review R1): Playwright's calls on `test` are read for what they are, and only Vitest's
  // and Playwright's `it` and `test` are runners.
  describe("Playwright's forms", () => {
    const PW = "import { expect, test } from '@playwright/test'\n"

    it('reads test.describe and its skip, fixme, only, serial and parallel forms as describes, with their headers', () => {
      const r = read(`${PW}
test.describe('ACCT-07 group', () => {
  test('ACCT-07.1 one', async () => {})
  test.describe.skip('skipped', () => {
    test('ACCT-07.2 two', async () => {})
  })
  test.describe.fixme('fixme', () => {
    test('three', async () => {})
  })
  test.describe.only('only', () => {
    test('four', async () => {})
  })
  test.describe.serial('serial', () => {
    test('five', async () => {})
  })
  test.describe.parallel('parallel', { tag: '@slow' }, () => {
    test('six', async () => {})
  })
  test.describe(() => {
    test('seven', async () => {})
  })
})
`)
      expect(r.parseErrors).toEqual([])
      expect(r.dynamic).toEqual([])
      expect(r.tests.map((t) => [t.title, t.ids, t.describe, t.headers])).toEqual([
        ['ACCT-07.1 one', ['ACCT-07.1'], ['ACCT-07 group'], ['test.describe']],
        ['ACCT-07.2 two', ['ACCT-07.2'], ['ACCT-07 group', 'skipped'], ['test.describe', 'test.describe.skip']],
        ['three', [], ['ACCT-07 group', 'fixme'], ['test.describe', 'test.describe.fixme']],
        ['four', [], ['ACCT-07 group', 'only'], ['test.describe', 'test.describe.only']],
        ['five', [], ['ACCT-07 group', 'serial'], ['test.describe', 'test.describe.serial']],
        ['six', [], ['ACCT-07 group', 'parallel'], ['test.describe', "test.describe.parallel({ tag: '@slow' })"]],
        ['seven', [], ['ACCT-07 group', ''], ['test.describe', 'test.describe']],
      ])
    })

    it('reads test.beforeEach, afterEach, beforeAll and afterAll as hooks of their describe, a titled one too', () => {
      const r = read(`${PW}
test.beforeAll(async () => {})
test.describe('d', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })
  test.afterEach('clean up', async () => {})
  test.afterAll(async () => {})
  test('ACCT-07.1 t', async () => {})
})
`)
      expect(r.dynamic).toEqual([])
      expect(r.tests.map((t) => t.title)).toEqual(['ACCT-07.1 t'])
      expect(r.hooks.map((h) => [h.name, h.describe, h.startLine, h.endLine])).toEqual([
        ['beforeAll', [], 3, 3],
        ['beforeEach', ['d'], 5, 7],
        ['afterEach', ['d'], 8, 8],
        ['afterAll', ['d'], 9, 9],
      ])
      expect(r.hooks[1]?.text).toBe("test.beforeEach(async ({ page }) => {\n    await page.goto('/')\n  })")
    })

    it('test.step is no test, and test.info(), a skip, fixme or fail inside a test body are neither tests nor dynamic titles', () => {
      const r = read(`${PW}
test('ACCT-07.1 one', async ({ page }) => {
  test.fail()
  test.skip(true, 'later')
  test.fixme()
  test.slow()
  test.info().annotations.push({ type: 'x' })
  await test.step('ACCT-07.4 a step', async () => {
    await page.goto('/')
  })
  await test.step.skip('ACCT-07.3 a skipped step', async () => {})
})
`)
      expect(r.tests.map((t) => [t.title, t.annotations])).toEqual([['ACCT-07.1 one', []]])
      expect(r.dynamic).toEqual([])
    })

    it('a title-less skip, fixme, fail, slow, use or describe.configure at file or describe scope applies to every test there, also those above it', () => {
      const r = read(`${PW}
test.use({ locale: 'de-DE' })
test('ACCT-07.1 one', async () => {})
test.describe('group', () => {
  test('ACCT-07.2 two', async () => {})
  test.skip(({ isMobile }) => isMobile, 'phones later')
  test.describe.configure({ mode: 'serial' })
  test.describe('inner', () => {
    test.fixme()
    test('three', async () => {})
  })
})
test.slow()
test.fail(true, 'known')
test.skip()
`)
      const file = ["test.use({ locale: 'de-DE' })", 'test.slow()', "test.fail(true, 'known')", 'test.skip()']
      const group = ["test.skip(({ isMobile }) => isMobile, 'phones later')", "test.describe.configure({ mode: 'serial' })"]
      expect(r.dynamic).toEqual([])
      expect(r.tests.map((t) => [t.title, t.describe, t.annotations])).toEqual([
        ['ACCT-07.1 one', [], file],
        ['ACCT-07.2 two', ['group'], [...file, ...group]],
        ['three', ['group', 'inner'], [...file, ...group, 'test.fixme()']],
      ])
      expect(r.tests.map((t) => t.headers)).toEqual([[], ['test.describe'], ['test.describe', 'test.describe']])
    })

    it('test.skip, fixme, fail and only with a title and a callback declare a test; with a non-literal title, a dynamic one', () => {
      const r = read(`${PW}
test.skip('ACCT-07.1 a', async () => {})
test.fixme('b', async () => {})
test.fail('c', async () => {})
test.only('d', async () => {})
test.fail.only('e', async () => {})
const name = 'f'
test.skip(name, async () => {})
`)
      expect(r.tests.map((t) => [t.title, t.kind, t.modifiers, t.annotations])).toEqual([
        ['ACCT-07.1 a', 'test', ['skip'], []],
        ['b', 'test', ['fixme'], []],
        ['c', 'test', ['fail'], []],
        ['d', 'test', ['only'], []],
        ['e', 'test', ['fail', 'only'], []],
      ])
      expect(r.dynamic).toEqual([9])
    })
  })

  describe('whose it and test are runners', () => {
    it("a function, a variable, a parameter or another package's export named it or test is none", () => {
      const local = read(
        "function test(name: string, fn: () => void) {\n  fn()\n}\ntest('ACCT-07.1 a helper call', () => {})\nconst it = (s: string) => s\nit('ACCT-07.2 not a test')\n",
      )
      expect(local.tests).toEqual([])
      expect(local.dynamic).toEqual([])
      const other = read("import { test } from 'node:test'\ntest('ACCT-07.1 node', () => {})\n")
      expect(other.tests).toEqual([])
      const shadowed = read(`import { it, test } from 'vitest'
it('ACCT-07.1 real', () => {})
const cases = [(s: string) => s]
cases.forEach((it) => {
  it('ACCT-07.2 a parameter')
})
function f() {
  const test = (s: string) => s
  test('ACCT-07.3 a local')
}
for (const test of cases) test('ACCT-07.4 a loop variable')
test('ACCT-07.5 real too', () => {})
`)
      expect(shadowed.tests.map((t) => t.title)).toEqual(['ACCT-07.1 real', 'ACCT-07.5 real too'])
      expect(shadowed.dynamic).toEqual([])
    })

    it("Vitest's and Playwright's it and test count: imported from vitest, @playwright/test or a module of the project (the e2e helpers), aliased, extended or global", () => {
      const r = readSpec(
        `import { it as check, test, describe as group } from 'vitest'
import { test as base } from '@playwright/test'
import { test as helpers } from './helpers'
const pw = base.extend<{ x: number }>({ x: 1 })
const twice = pw.extend({})
group('g', () => {
  check('one', () => {})
  test('two', () => {})
})
pw('three', async () => {})
twice('four', async () => {})
helpers('five', async () => {})
`,
        'e2e/x.spec.ts',
        PREFIXES,
      )
      expect(r.tests.map((t) => [t.title, t.kind, t.describe])).toEqual([
        ['one', 'it', ['g']],
        ['two', 'test', ['g']],
        ['three', 'test', []],
        ['four', 'test', []],
        ['five', 'test', []],
      ])
      expect(r.dynamic).toEqual([])
      // A module of the project through the `@/` alias (src/) is one too; another package is not.
      const alias = read("import { it } from '@/test-utils/runner'\nimport { test } from '@other/package'\nit('seven', () => {})\ntest('eight', () => {})\n")
      expect(alias.tests.map((t) => t.title)).toEqual(['seven'])
      // With no import of it, test or describe, they are the runner's globals.
      expect(read("describe('d', () => {\n  it('six', () => {})\n})").tests.map((t) => t.title)).toEqual(['six'])
    })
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
