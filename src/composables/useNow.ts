import { onScopeDispose, readonly, ref, type Ref } from 'vue'

/**
 * The current moment, read again every `everyMs` and whenever the page is shown again (a sleeping
 * device runs no timer), for a text that says how long ago something was. Cleans up with its
 * effect scope.
 */
export function useNow(everyMs = 60 * 1000): Readonly<Ref<Date>> {
  const now = ref(new Date())
  const refresh = () => {
    now.value = new Date()
  }
  const timer = setInterval(refresh, everyMs)
  const onVisibility = () => {
    if (document.visibilityState === 'visible') refresh()
  }
  document.addEventListener('visibilitychange', onVisibility)
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  })
  return readonly(now)
}
