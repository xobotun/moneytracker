import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import TagTreeRow from '../tags/TagTreeRow.vue'
import type { TreeRow } from '@/tags/tree'
import { KIND_ICONS, type TagLook } from '@/tags/look'

const src = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8')
// jsdom computes no style sheets, so the rule is read from the source it lives in.
const css = src('assets/main.css').replace(/\/\*[\s\S]*?\*\//g, '')

describe('wide rows with buttons at their right end', () => {
  it('APP-11.1 a Tags row carries the shared row-hover class', () => {
    const wrapper = mount(TagTreeRow, {
      global: { plugins: [PrimeVue] },
      props: {
        row: {
          tag: { id: 'abc', name: 'Food', archived_at_utc: null, description: '' },
          depth: 0,
          hasChildren: false,
          open: false,
        } as unknown as TreeRow,
        look: {
          colour: 'blue',
          icon: KIND_ICONS.category,
          fallback: KIND_ICONS.category,
        } as TagLook,
        otherNames: [],
        link: null,
        facts: [],
        detailed: true,
        duplicate: false,
        noun: 'category',
      },
    })
    expect(wrapper.classes()).toContain('row-hover')
  })

  it.each([
    'views/TagsView.vue',
    'views/AccountsView.vue',
    'components/accounts/AccountsByCurrency.vue',
    'components/budgets/MoveRowItem.vue',
    'components/import/ImportRulesList.vue',
    'components/import/ImportDeviceFiles.vue',
    'components/import/ImportFileList.vue',
  ])('APP-11.1 %s marks its rows with row-hover', (file) => {
    expect(src(file)).toMatch(/class="row-hover /)
  })

  it('APP-11.1 the band shows on hover and focus-within, from the PC width, only where a pointer hovers', () => {
    expect(css).toMatch(/@media \(min-width: 768px\) and \(hover: hover\)/)
    expect(css).toContain('.row-hover:hover')
    expect(css).toContain('.row-hover:focus-within')
    expect(css).toContain('.dark .row-hover:hover')
    const rule = css.slice(css.indexOf('.row-hover:hover'))
    expect(rule).not.toMatch(/padding|border|margin/)
  })
})
