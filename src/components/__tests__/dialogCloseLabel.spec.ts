import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom computes no style sheets, so the label's rule is read from the source it lives in.
const css = readFileSync(resolve(__dirname, '../../assets/main.css'), 'utf8')

describe('dialog close button', () => {
  it('APP-08.9 shows the word of its accessible name beside the ✕ from md up (768 px), for every PrimeVue dialog', () => {
    const media = css.match(
      /@media \(min-width: 768px\) \{[^@]*?\.p-dialog-close-button[\s\S]*?\n\}/,
    )
    expect(media, 'a min-width 768px block styling .p-dialog-close-button').not.toBeNull()
    expect(media![0]).toContain('content: attr(aria-label)')
    expect(media![0]).toContain('visibility: visible')
    // Below 768 px nothing in the rule applies: the icon alone stays.
    expect(css).not.toMatch(/\n\.p-dialog-close-button[^{]*::after/)
  })
})
