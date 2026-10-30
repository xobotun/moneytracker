import { onScopeDispose, readonly, ref, type Ref } from 'vue'
import { todayLocal } from '@/money/dates'

/**
 * The device's date and the current moment, kept current: both are re-read at
 * the next local midnight and whenever the page is shown again (a sleeping
 * device runs no timer). `today` changes only when the date does, so what
 * watches it (the Transactions list's params) reloads once a day, not on every
 * wake-up. Cleans up with its effect scope.
 */
export function useToday(): { today: Readonly<Ref<string>>; now: Readonly<Ref<Date>> } {
  const now = ref(new Date())
  const today = ref(todayLocal(now.value))
  let timer: ReturnType<typeof setTimeout> | undefined

  function refresh() {
    clearTimeout(timer)
    now.value = new Date()
    const date = todayLocal(now.value)
    if (date !== today.value) today.value = date
    const next = new Date(now.value.getFullYear(), now.value.getMonth(), now.value.getDate() + 1)
    timer = setTimeout(refresh, next.getTime() - now.value.getTime())
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') refresh()
  }

  refresh()
  document.addEventListener('visibilitychange', onVisibility)
  onScopeDispose(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  })

  return { today: readonly(today), now: readonly(now) }
}
