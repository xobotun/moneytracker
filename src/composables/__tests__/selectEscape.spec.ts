import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { installSelectEscape } from '../selectEscape'

const OPTIONS = ['One', 'Two']

/** A Dialog holding a Select, and a Select outside any dialog. */
const Host = defineComponent({
  props: { dialog: { type: Boolean, default: true } },
  emits: ['closed'],
  setup(props, { emit }) {
    const visible = ref(true)
    const value = ref<string | null>(null)
    const select = (id: string) =>
      h(Select, {
        inputId: id,
        modelValue: value.value,
        'onUpdate:modelValue': (v: string | null) => (value.value = v),
        options: OPTIONS,
      })
    return () =>
      props.dialog
        ? h(
            Dialog,
            {
              visible: visible.value,
              'onUpdate:visible': (v: boolean) => {
                visible.value = v
                if (!v) emit('closed')
              },
              header: 'A dialog',
              modal: true,
            },
            () => select('inside'),
          )
        : h('div', [select('outside')])
  },
})

function pressEscape(target: Element): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  })
  target.dispatchEvent(event)
  return event
}

describe('installSelectEscape', () => {
  let wrapper: VueWrapper | null = null
  let stop: (() => void) | null = null

  beforeAll(stubBrowser)

  beforeEach(() => {
    stop = installSelectEscape()
  })
  afterEach(() => {
    stop?.()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function mountHost(dialog = true) {
    wrapper = mount(Host, {
      attachTo: document.body,
      props: { dialog },
      global: {
        plugins: [[PrimeVue, { theme: { preset: Aura } }]],
        stubs: { transition: false }, // a Dialog listens for Escape once it has entered
      },
    })
    await settle()
    return wrapper
  }
  const combobox = (id: string) => document.getElementById(id) as HTMLElement
  const expanded = (id: string) => combobox(id).getAttribute('aria-expanded')

  it('APP-08.5 Escape on a closed Select closes its dialog', async () => {
    const w = await mountHost()
    expect(expanded('inside')).toBe('false')
    pressEscape(combobox('inside'))
    await settle()
    expect(w.emitted('closed')).toHaveLength(1)
  })

  it('APP-08.5 an open list closes first, the dialog stays', async () => {
    const w = await mountHost()
    combobox('inside').closest('.p-select')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(expanded('inside')).toBe('true')
    pressEscape(combobox('inside'))
    await settle()
    expect(expanded('inside')).toBe('false')
    expect(w.emitted('closed')).toBeUndefined()
    pressEscape(combobox('inside'))
    await settle()
    expect(w.emitted('closed')).toHaveLength(1)
  })

  it('a Select outside a dialog is left alone', async () => {
    await mountHost(false)
    const heard = vi.fn()
    document.addEventListener('keydown', heard)
    const event = pressEscape(combobox('outside'))
    document.removeEventListener('keydown', heard)
    // PrimeVue's own handler stops it; the listener did not send another one.
    expect(heard).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)
  })

  it('installing twice handles one Escape once', async () => {
    const w = await mountHost()
    const again = installSelectEscape()
    const heard = vi.fn((e: KeyboardEvent) => e.code === 'Escape')
    document.addEventListener('keydown', heard)
    pressEscape(combobox('inside'))
    document.removeEventListener('keydown', heard)
    await settle()
    expect(heard).toHaveBeenCalledTimes(1)
    expect(w.emitted('closed')).toHaveLength(1)
    again()
  })

  it('the returned function uninstalls', async () => {
    const w = await mountHost()
    stop!()
    pressEscape(combobox('inside'))
    await settle()
    expect(w.emitted('closed')).toBeUndefined()
    stop = null
  })

  it('APP-08.5 a second install after the stop works again, and a repeated stop is harmless', async () => {
    const w = await mountHost()
    stop!()
    stop!()
    stop = installSelectEscape()
    pressEscape(combobox('inside'))
    await settle()
    expect(w.emitted('closed')).toHaveLength(1)
  })

  it('APP-08.5 a stop that already ran does not remove a later install', async () => {
    const w = await mountHost()
    const first = stop!
    first()
    stop = installSelectEscape()
    first() // the old stop again: the new install must stay
    pressEscape(combobox('inside'))
    await settle()
    expect(w.emitted('closed')).toHaveLength(1)
  })

  it('APP-08.5 overlapping installs on one document keep the listener until the last stop', async () => {
    const w = await mountHost()
    const second = installSelectEscape()
    stop!()
    stop = null
    pressEscape(combobox('inside'))
    await settle()
    expect(w.emitted('closed')).toHaveLength(1) // the second install still works
    second()
    second() // a repeated stop does not take the count below zero
    const third = installSelectEscape()
    third()
  })

  it('APP-08.5 a Select in a popover (role dialog, not a Dialog) is left alone', () => {
    document.body.innerHTML =
      '<div role="dialog" data-pc-name="popover"><div data-pc-name="select"><span role="combobox" aria-expanded="false"></span></div></div>'
    const heard = vi.fn()
    document.addEventListener('keydown', heard)
    document
      .querySelector('[role="combobox"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
    document.removeEventListener('keydown', heard)
    expect(heard).toHaveBeenCalledTimes(1) // the original event, not stopped and not repeated
  })

  it('APP-08.5 each document has its own install', () => {
    const other = document.implementation.createHTMLDocument('other')
    const stopOther = installSelectEscape(other)
    const add = vi.spyOn(other, 'removeEventListener')
    stop!()
    expect(add).not.toHaveBeenCalled() // stopping the main document's install leaves the other's
    stopOther()
    expect(add).toHaveBeenCalledTimes(1)
    stop = null
  })
})
