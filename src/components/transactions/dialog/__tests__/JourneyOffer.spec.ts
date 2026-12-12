import { describe, it, expect, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import JourneyOffer from '../JourneyOffer.vue'

// The offer line alone (design §6.8, UX12); how the dialog shows it, marks it offered and joins
// is in TransactionDialog.spec.ts ("the journey offer") and DialogFieldsPhone.spec.ts.
describe('JourneyOffer', () => {
  let wrapper: VueWrapper | null = null
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function mountOffer(props: { name: string; error?: string | null }) {
    wrapper = mount(JourneyOffer, {
      props,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    return wrapper
  }
  const buttons = () => wrapper!.findAll('button')

  it('asks in one line, with Not now and Join', () => {
    mountOffer({ name: 'Lisbon' })
    expect(wrapper!.find('p').text()).toBe('Lisbon is under way. Join it on this device?')
    expect(buttons().map((b) => b.text())).toEqual(['Not now', 'Join'])
    expect(wrapper!.find('[role=alert]').exists()).toBe(false)
    // Never a submit: Enter in the form saves, it does not join.
    expect(buttons().map((b) => b.attributes('type'))).toEqual(['button', 'button'])
    // Join names what it joins; Not now is low emphasis.
    expect(buttons()[1]!.attributes('aria-label')).toBe('Join Lisbon on this device')
    expect(buttons()[0]!.classes()).toContain('p-button-text')
  })

  it('TXN-14.11 stays one line for a long name: the name is cut, the rest and the buttons keep their width', () => {
    const long = 'A very long journey name that would not fit a phone'
    mountOffer({ name: long })
    const p = wrapper!.get('p')
    expect(p.classes()).toEqual(expect.arrayContaining(['whitespace-nowrap', 'min-w-0']))
    const name = wrapper!.get('[data-offer-name]')
    expect(name.text()).toBe(long)
    expect(name.classes()).toEqual(expect.arrayContaining(['truncate', 'min-w-0']))
    expect(p.attributes('title')).toBe(long)
    // The question gives way below md; "is under way." and the buttons do not shrink.
    const spans = p.findAll('span')
    expect(spans[1]!.classes()).toContain('shrink-0')
    expect(spans[2]!.classes()).toContain('max-md:hidden')
    expect(buttons().every((b) => b.classes().includes('shrink-0'))).toBe(true)
  })

  it('tells which was pressed', async () => {
    mountOffer({ name: 'Lisbon' })
    await buttons()[0]!.trigger('click')
    await buttons()[1]!.trigger('click')
    expect(wrapper!.emitted('dismiss')).toHaveLength(1)
    expect(wrapper!.emitted('join')).toHaveLength(1)
  })

  it('says why a Join did not hold', () => {
    mountOffer({ name: 'Lisbon', error: 'Could not join Lisbon on this device. disk full' })
    const error = wrapper!.find('[role=alert]')
    expect(error.text()).toBe('Could not join Lisbon on this device. disk full')
  })
})
