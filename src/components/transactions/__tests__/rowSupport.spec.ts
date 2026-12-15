import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useRowSupport } from '../rowShared'
import { DAY, txn } from './fixtures'

const held = vi.hoisted(() => ({
  today: null as { value: string } | null,
  show: null as ((...args: unknown[]) => void) | null,
}))
vi.mock('@/composables/useToday', () => ({
  useToday: () => ({ today: held.today, now: { value: new Date() } }),
}))
vi.mock('@/views/useDayRates', () => ({
  useDayRates: () => ({ tableFor: () => ({}), need: vi.fn(), show: held.show }),
}))

describe('useRowSupport', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    held.today = ref('2026-10-28')
    held.show = vi.fn()
  })

  it('RATES-08.12 tells the rates a new device day, and only when the day changed', async () => {
    const rows = ref([txn()])
    const scope = effectScope()
    scope.run(() => useRowSupport(() => rows.value))
    const show = held.show as ReturnType<typeof vi.fn>
    expect(show).toHaveBeenCalledTimes(1)
    expect(show.mock.calls[0]![0]).toEqual(new Map([[DAY, [['KZT', 'EUR'], ['GEL', 'EUR']]]]))
    expect(show.mock.calls[0]![1]).toEqual({ newDay: false })
    // The rows change on the same day: not a new day.
    rows.value = [...rows.value]
    await nextTick()
    expect(show.mock.calls[1]![1]).toEqual({ newDay: false })
    // Midnight passes with the same days on the list.
    held.today!.value = '2026-10-29'
    await nextTick()
    expect(show.mock.calls[2]![1]).toEqual({ newDay: true })
    scope.stop()
  })
})
