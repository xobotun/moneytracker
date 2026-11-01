import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, it, expect } from 'vitest'

const SRC = join(__dirname, '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path)
    if (!/\.(vue|ts)$/.test(name) || /\.(spec|test)\.ts$/.test(name)) return []
    return [path]
  })
}

// A Tailwind class with a width variant: starts a token, e.g. `sm:flex`, `max-lg:hidden`.
const OTHER_WIDTH_CLASS = /(^|[\s'"`{])(max-)?(sm|lg|xl):[a-z!-]/

describe('breakpoints', () => {
  it('uses one phone width (md) for every responsive class', () => {
    const offenders = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          OTHER_WIDTH_CLASS.test(line) ? [`${relative(SRC, file)}:${i + 1}: ${line.trim()}`] : [],
        ),
    )
    expect(offenders).toEqual([])
  })
})
