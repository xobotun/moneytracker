import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import MultiSelect from 'primevue/multiselect'
import AutoComplete from 'primevue/autocomplete'
import TreeSelect from 'primevue/treeselect'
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
    const combo = document.querySelector('[role="combobox"]')!
    const atTarget = vi.fn()
    const atDocument = vi.fn()
    combo.addEventListener('keydown', atTarget)
    document.addEventListener('keydown', atDocument)
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    combo.dispatchEvent(event)
    document.removeEventListener('keydown', atDocument)
    // Untouched: it reaches its target, bubbles on to the document once, and is not prevented.
    expect(atTarget).toHaveBeenCalledTimes(1)
    expect(atDocument).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(false)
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

describe('installSelectEscape: the other kinds of select', () => {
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

  const TREE = [{ key: 'a', label: 'One' }, { key: 'b', label: 'Two' }]
  const KINDS = ['multiselect', 'autocomplete', 'treeselect'] as const

  const Host = defineComponent({
    props: { kind: { type: String, required: true } },
    emits: ['closed'],
    setup(props, { emit }) {
      const visible = ref(true)
      const model = ref<unknown>(props.kind === 'multiselect' ? [] : props.kind === 'treeselect' ? {} : '')
      const suggestions = ref<string[]>([])
      const field = () => {
        if (props.kind === 'multiselect')
          return h(MultiSelect, {
            inputId: 'kind',
            modelValue: model.value as string[],
            'onUpdate:modelValue': (v: string[]) => (model.value = v),
            options: OPTIONS,
          })
        if (props.kind === 'autocomplete')
          return h(AutoComplete, {
            inputId: 'kind',
            dropdown: true,
            modelValue: model.value as string,
            'onUpdate:modelValue': (v: string) => (model.value = v),
            suggestions: suggestions.value,
            onComplete: () => (suggestions.value = OPTIONS),
          })
        return h(TreeSelect, {
          inputId: 'kind',
          modelValue: model.value as Record<string, boolean>,
          'onUpdate:modelValue': (v: Record<string, boolean>) => (model.value = v),
          options: TREE,
        })
      }
      return () =>
        h(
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
          field,
        )
    },
  })

  async function mountKind(kind: string) {
    wrapper = mount(Host, {
      attachTo: document.body,
      props: { kind },
      global: {
        plugins: [[PrimeVue, { theme: { preset: Aura } }]],
        stubs: { transition: false },
      },
    })
    await settle()
    return wrapper
  }
  const input = () => document.getElementById('kind') as HTMLElement
  const expanded = () => input().getAttribute('aria-expanded')
  async function open(kind: string) {
    if (kind === 'autocomplete') {
      document
        .querySelector('[data-pc-name="autocomplete"] button')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    } else {
      document
        .querySelector(`[data-pc-name="${kind}"]`)!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
    await settle()
  }

  it('APP-08.7 Escape after typing into an AutoComplete, before its search has shown the list, leaves the dialog open', async () => {
    const w = await mountKind('autocomplete')
    const field = input() as HTMLInputElement
    field.value = 'O'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    expect(expanded()).toBe('false') // the search delay has not run out
    const event = pressEscape(field)
    expect(event.defaultPrevented).toBe(true)
    await settle()
    expect(w.emitted('closed')).toBeUndefined()
    // Once the search has settled, Escape works as on any select: list open closes it, then the dialog.
    await new Promise((r) => setTimeout(r, 500))
    await settle()
    if (expanded() === 'true') {
      pressEscape(field)
      await settle()
    }
    pressEscape(field)
    await settle()
    expect(w.emitted('closed')).toHaveLength(1)
  })

  it('APP-08.7 the window restarts on every keystroke: Escape within 400 ms of the last one still leaves the dialog open', async () => {
    const w = await mountKind('autocomplete')
    const field = input() as HTMLInputElement
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      for (const at of [0, 150, 300]) {
        if (at > 0) vi.advanceTimersByTime(150)
        field.value += 'O'
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }
      vi.advanceTimersByTime(150) // 450 ms after the first keystroke, 150 ms after the last
      pressEscape(field)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      expect(w.emitted('closed')).toBeUndefined()
      vi.advanceTimersByTime(300) // 450 ms after the last keystroke: the window is over
      pressEscape(field)
      for (let i = 0; i < 5; i++) await Promise.resolve()
      expect(w.emitted('closed')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  for (const kind of KINDS) {
    it(`APP-08.5 Escape on a closed ${kind} closes its dialog`, async () => {
      const w = await mountKind(kind)
      expect(expanded()).toBe('false')
      pressEscape(input())
      await settle()
      expect(w.emitted('closed')).toHaveLength(1)
    })

    it(`APP-08.5 an open ${kind} list closes first, the dialog stays`, async () => {
      const w = await mountKind(kind)
      await open(kind)
      expect(expanded()).toBe('true')
      pressEscape(input())
      await settle()
      expect(expanded()).toBe('false')
      expect(w.emitted('closed')).toBeUndefined()
      pressEscape(input())
      await settle()
      expect(w.emitted('closed')).toHaveLength(1)
    })
  }
})
