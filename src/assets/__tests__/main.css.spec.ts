import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/assets/main.css', 'utf8')

// jsdom does not apply the theme's stylesheet, so the rule is pinned by its text; the real colours
// were looked at in the browser (the group dialog's empty name, focused).
describe('main.css', () => {
  it('a refused (invalid) field keeps its red border while it has the focus', () => {
    // PrimeVue's focus border (specificity 0,3,0) beats its invalid border; these are stronger.
    // Every refusable field is one of these: an InputText (also inside InputNumber, DatePicker and
    // a single AutoComplete), a Select, or a MultiSelect (a budget's Into accounts).
    for (const selector of [
      '.p-inputtext.p-invalid:enabled:focus',
      '.p-select.p-invalid.p-focus',
      '.p-multiselect.p-invalid:not(.p-disabled).p-focus',
    ]) {
      expect(css).toContain(selector)
    }
    expect(css).toContain('--p-form-field-invalid-border-color')
  })

  it('APP-12.1 no pull-to-refresh: the document and <main>, the one scroller, take no vertical overscroll', () => {
    const rule = /(?:^|\n)\s*html,\s*body,\s*main\s*\{([^}]*)\}/.exec(css)
    expect(rule).not.toBeNull()
    expect(rule![1]).toMatch(/overscroll-behavior-y:\s*none/)
  })
})
