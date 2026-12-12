import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// A `<label for>` names nothing for a PrimeVue Select: the combobox it renders is a span, which
// is not labelable. So every Select in the app names itself with `aria-label` or `aria-labelledby`.

const SRC = join(__dirname, '..', '..')

function vueFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : vueFiles(path)
    return name.endsWith('.vue') ? [path] : []
  })
}

describe('Select names', () => {
  it('APP-08.6 every PrimeVue Select carries aria-label or aria-labelledby', () => {
    const unnamed: string[] = []
    let count = 0
    for (const file of vueFiles(SRC)) {
      const text = readFileSync(file, 'utf8')
      // The opening tag of each `<Select`, up to the first `>` outside a quoted attribute value.
      for (const m of text.matchAll(/<Select\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
        count++
        if (!/\baria-label(?:ledby)?=|:aria-label(?:ledby)?=|\bariaLabel/.test(m[1]!)) {
          const line = text.slice(0, m.index).split('\n').length
          unnamed.push(`${file.slice(SRC.length)}:${line}`)
        }
      }
    }
    expect(count).toBeGreaterThan(30)
    expect(unnamed).toEqual([])
  })
})
