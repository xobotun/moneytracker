import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { button, settle } from '@/components/tags/__tests__/dom'
import ConfirmActionDialog from '../ConfirmActionDialog.vue'

afterEach(() => (document.body.innerHTML = ''))

function open(props: Record<string, unknown> = {}) {
  return mount(ConfirmActionDialog, {
    attachTo: document.body,
    global: { plugins: [PrimeVue] },
    props: { visible: true, header: 'Remove file?', confirmLabel: 'Remove', ...props },
    slots: { default: '<p>Are you sure?</p>' },
  })
}

describe('ConfirmActionDialog', () => {
  it('shows the words, a Cancel that closes and a confirming Button that asks the caller', async () => {
    const w = open()
    await settle()
    expect(document.body.textContent).toContain('Remove file?')
    expect(document.body.textContent).toContain('Are you sure?')
    button('Remove').click()
    expect(w.emitted('confirm')).toHaveLength(1)
    expect(w.emitted('update:visible')).toBeUndefined()
    button('Cancel').click()
    expect(w.emitted('update:visible')?.[0]).toEqual([false])
  })

  it('takes its own Cancel words', async () => {
    open({ cancelLabel: 'Keep them' })
    await settle()
    expect(button('Keep them')).toBeTruthy()
  })
})
