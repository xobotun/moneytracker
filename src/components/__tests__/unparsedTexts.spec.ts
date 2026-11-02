import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import {
  provideUnparsedTexts,
  useUnparsedText,
  type UnparsedText,
  type UnparsedTexts,
} from '../unparsedTexts'

// A form keeps its fields' unparsed text by input id: a field that comes back in the same render
// starts from it; one gone for good takes it along.

/** A field with input id `id`: what it was given back on mount, and its `hold` / `release`. */
const Field = defineComponent({
  props: { id: { type: String, required: true } },
  setup(props, { expose }) {
    const side = useUnparsedText(() => props.id)
    expose(side)
    return () => h('input', { id: props.id })
  },
})

describe('unparsed texts', () => {
  let wrapper: VueWrapper | null = null
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  /** A form showing `which` field (a: one layout, b: the other, null: none), both with id `x`. */
  function mountForm() {
    const which = ref<'a' | 'b' | null>('a')
    const field = ref<{ kept: UnparsedText | undefined; hold(t: string, e: string): void } | null>(
      null,
    )
    let texts!: UnparsedTexts
    const Form = defineComponent({
      setup() {
        texts = provideUnparsedTexts()
        return () =>
          which.value === null
            ? h('p')
            : h(Field, { key: which.value, id: 'x', ref: (el) => (field.value = el as never) })
      },
    })
    wrapper = mount(Form)
    return { which, field, texts: () => texts }
  }

  it('a field that comes back in the same render starts from its text', async () => {
    const { which, field, texts } = mountForm()
    expect(field.value!.kept).toBeUndefined()
    field.value!.hold('12a', 'Not an amount')

    which.value = 'b'
    await nextTick()
    await nextTick()

    expect(field.value!.kept).toEqual({ text: '12a', error: 'Not an amount' })
    expect([...texts().byId.keys()]).toEqual(['x'])
  })

  it('a field gone for good takes its text along', async () => {
    const { which, field, texts } = mountForm()
    field.value!.hold('12a', 'Not an amount')

    which.value = null
    await nextTick()
    await nextTick()

    expect(texts().byId.size).toBe(0)
  })

  it('outside a form, a field keeps nothing', () => {
    wrapper = mount(Field, { props: { id: 'x' } })
    const side = wrapper.vm as unknown as { kept: unknown; hold(t: string, e: string): void }
    side.hold('12a', 'Not an amount')
    expect(side.kept).toBeUndefined()
  })
})
