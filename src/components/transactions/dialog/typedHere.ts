import { inject, provide, reactive, type InjectionKey } from 'vue'

/**
 * The part amounts (input ids) the user typed in this dialog opening. The dialog keeps them, not
 * the split editor, so a layout swap (a phone turning across `md`) that mounts the editor again
 * still shows those digits as typed instead of rounded to the currency's decimals.
 */
const KEY: InjectionKey<Set<string>> = Symbol('typed here')

/** The dialog's set, for the editors under it. */
export function provideTypedHere(): Set<string> {
  const set = reactive(new Set<string>())
  provide(KEY, set)
  return set
}

/** The set of the dialog around, or a private one outside a dialog that keeps it. */
export function useTypedHere(): Set<string> {
  return inject(KEY, null) ?? reactive(new Set<string>())
}
