import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import FooterQuestion from '../FooterQuestion.vue'

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function ask(props: { question: string; keepLabel: string; confirmLabel: string }) {
  wrapper = mount(FooterQuestion, {
    props,
    attachTo: document.body,
    global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
  })
  return wrapper
}

describe('FooterQuestion', () => {
  it('APP-08.8 puts the discard question like the delete question: both buttons in one group, Discard in the danger style', () => {
    const discard = ask({
      question: 'Discard your changes?',
      keepLabel: 'Keep editing',
      confirmLabel: 'Discard',
    })
    const buttons = discard.findAll('button')
    expect(buttons.map((b) => b.text())).toEqual(['Keep editing', 'Discard'])
    // One wrapper holds both buttons, so on a phone they wrap together under the question.
    expect(buttons[0]!.element.parentElement).toBe(buttons[1]!.element.parentElement)
    expect(buttons[0]!.element.parentElement).not.toBe(discard.element)
    expect(buttons[1]!.classes()).toContain('p-button-danger')
    expect(buttons[0]!.classes()).not.toContain('p-button-danger')
  })
})
