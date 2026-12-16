import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom computes no style sheets, so the rule is read from the source it lives in.
const css = readFileSync(resolve(__dirname, '../../assets/main.css'), 'utf8').replace(
  /\/\*[\s\S]*?\*\//g,
  '',
)

function rulesFor(selector: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1]!.split(',').some((s) => s.trim() === selector))
    .map((m) => m[2]!)
}

describe('list group headers', () => {
  const lists = [
    ['.p-select-overlay .p-select-option-group', '.dark .p-select-overlay .p-select-option-group'],
    [
      '.p-multiselect-overlay .p-multiselect-option-group',
      '.dark .p-multiselect-overlay .p-multiselect-option-group',
    ],
    [
      '.p-autocomplete-overlay .p-autocomplete-option-group',
      '.dark .p-autocomplete-overlay .p-autocomplete-option-group',
    ],
    ['.p-listbox .p-listbox-option-group', '.dark .p-listbox .p-listbox-option-group'],
  ] as const

  it.each(lists)(
    'APP-10.1 %s gets a darker band, tight vertical padding and a dark-scheme colour',
    (light, dark) => {
      const lightRule = rulesFor(light).join(';')
      expect(lightRule).toContain('background: var(--p-surface-200)')
      expect(lightRule).toMatch(/padding-block:\s*0\.125rem/)
      expect(rulesFor(dark).join(';')).toContain('background: var(--p-surface-950)')
    },
  )

  it('APP-10.1 leaves display alone, so a header hidden for its empty label stays hidden', () => {
    const all = lists.flatMap(([l, d]) => [...rulesFor(l), ...rulesFor(d)]).join(';')
    expect(all).not.toMatch(/display\s*:/)
  })
})
