import { describe, it, expect, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import DemoDataSetting from '../DemoDataSetting.vue'
import { useAccountsStore } from '@/stores/accounts'
import { useTagsStore } from '@/stores/tags'

// What the mocked generator does; a plain function, so a rejection is only ever created when called.
let generate: () => Promise<number> = async () => 0
vi.mock('@/db/init', () => ({ getDatabase: () => ({}) }))
vi.mock('@/transactions/demoData', () => ({ addDemoTransactions: () => generate() }))

async function press() {
  setActivePinia(createPinia())
  const loadAccounts = vi.spyOn(useAccountsStore(), 'load').mockResolvedValue()
  const loadTags = vi.spyOn(useTagsStore(), 'load').mockResolvedValue()
  const wrapper = mount(DemoDataSetting, { global: { plugins: [PrimeVue] } })
  await wrapper.find('button').trigger('click')
  // The generator is a dynamic import: wait until the click has been handled.
  await vi.waitFor(() => expect(loadAccounts).toHaveBeenCalled())
  await flushPromises()
  return { wrapper, loadAccounts, loadTags }
}

describe('DemoDataSetting', () => {
  it('reports the count, warns about syncing, and reloads both stores', async () => {
    generate = async () => 300
    const { wrapper, loadAccounts, loadTags } = await press()
    expect(wrapper.text()).toContain('Added 300 demo transactions.')
    expect(wrapper.text()).toContain('Demo rows sync like any others.')
    expect(loadAccounts).toHaveBeenCalledOnce()
    expect(loadTags).toHaveBeenCalledOnce()
  })

  it('reloads both stores and shows the message when generation fails midway', async () => {
    generate = async () => {
      throw new Error('disk full')
    }
    const { wrapper, loadAccounts, loadTags } = await press()
    expect(wrapper.text()).toContain('disk full')
    expect(wrapper.text()).not.toContain('Added')
    expect(loadAccounts).toHaveBeenCalledOnce()
    expect(loadTags).toHaveBeenCalledOnce()
  })

  it('shows a message for a throw that is not an Error', async () => {
    generate = async () => {
      throw 'boom'
    }
    const { wrapper } = await press()
    expect(wrapper.text()).toContain('boom')
  })
})
