import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ImportDropZone from '../ImportDropZone.vue'

const file = (name: string) => new File(['x'], name, { type: 'text/csv' })

describe('ImportDropZone', () => {
  it('says what it takes, and its compact form says less', () => {
    const w = mount(ImportDropZone)
    expect(w.text()).toContain('Drop statements here')
    expect(w.text()).toContain('or click to choose files: one file or many at once')
    expect(w.text()).toContain('Reads now: Revolut CSV, PDF and savings statements, MoneyLover CSV.')
    expect(w.find('button').text()).toBe('Choose files')
    const compact = mount(ImportDropZone, { props: { compact: true } })
    expect(compact.text()).toContain('Drop more files here, or click to add')
    expect(compact.text()).not.toContain('Drop statements here')
  })

  it('a drop stages every file dropped', async () => {
    const w = mount(ImportDropZone)
    const files = [file('a.csv'), file('b.pdf')]
    await w.get('[data-testid=drop-zone]').trigger('drop', { dataTransfer: { files } })
    expect(w.emitted('dropped')).toEqual([[files]])
  })

  it('a drop of nothing emits nothing', async () => {
    const w = mount(ImportDropZone)
    await w.get('[data-testid=drop-zone]').trigger('drop', { dataTransfer: { files: [] } })
    expect(w.emitted('dropped')).toBeUndefined()
  })

  it('clicking the zone opens the picker for several files', async () => {
    const w = mount(ImportDropZone, { attachTo: document.body })
    const input = w.get<HTMLInputElement>('input[type=file]')
    expect(input.element.multiple).toBe(true)
    expect(input.attributes('accept')).toBe('.csv,.pdf,text/csv,application/pdf')
    let opened = 0
    input.element.addEventListener('click', () => opened++)
    await w.get('[data-testid=drop-zone]').trigger('click')
    expect(opened).toBe(1)
    // The Button inside the zone opens it once, not twice.
    await w.get('button').trigger('click')
    expect(opened).toBe(2)
    w.unmount()
  })

  it('stages what the picker chose', async () => {
    const w = mount(ImportDropZone)
    const input = w.get<HTMLInputElement>('input[type=file]')
    const files = [file('a.csv'), file('b.csv')]
    Object.defineProperty(input.element, 'files', { value: files, configurable: true })
    await input.trigger('change')
    expect(w.emitted('dropped')).toEqual([[files]])
  })

  it('shows the drag-over state', async () => {
    const w = mount(ImportDropZone)
    const zone = w.get('[data-testid=drop-zone]')
    expect(zone.attributes('data-dragging')).toBe('false')
    await zone.trigger('dragenter')
    expect(zone.attributes('data-dragging')).toBe('true')
    expect(zone.classes()).toContain('border-emerald-500')
    await zone.trigger('dragleave')
    expect(zone.attributes('data-dragging')).toBe('false')
  })

  it('has a green hover border', () => {
    const w = mount(ImportDropZone)
    expect(w.get('[data-testid=drop-zone]').classes()).toContain('hover:border-emerald-500')
  })

  it('names a file already in the review', () => {
    const w = mount(ImportDropZone, { props: { already: ['a.csv', 'b.pdf'] } })
    expect(w.text()).toContain('a.csv is already in this review')
    expect(w.text()).toContain('b.pdf is already in this review')
  })
})
