import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import ImportResume from '../ImportResume.vue'

const mountIt = (props: { waiting: number; period: string | null }) =>
  mount(ImportResume, { props, global: { plugins: [PrimeVue] } })

describe('ImportResume', () => {
  it('says what still waits', () => {
    const w = mountIt({ waiting: 6, period: '1 Nov – 11 Nov' })
    expect(w.text()).toContain('An import is not finished')
    expect(w.text()).toContain('6 lines from 1 Nov – 11 Nov still wait for you.')
    expect(mountIt({ waiting: 1, period: null }).text()).toContain('1 line still waits for you.')
  })

  it('Continue emits continue', async () => {
    const w = mountIt({ waiting: 6, period: null })
    const b = w.findAll('button').find((x) => x.text() === 'Continue the review')!
    await b.trigger('click')
    expect(w.emitted('continue')).toHaveLength(1)
  })
})
