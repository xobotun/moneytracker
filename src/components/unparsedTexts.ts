import { inject, nextTick, onBeforeUnmount, provide, reactive, type InjectionKey } from 'vue'

/** A field's text that is no value as typed ("12a"), and why ("Not an amount"). */
export interface UnparsedText {
  text: string
  error: string
}

/**
 * What a form's fields hold that does not parse, by input id. The form keeps it, not the field,
 * so a field that goes and comes back in the same render (the transaction dialog's layouts
 * swapping as a phone turns across `md`, its account amount moving to another account's row on
 * a kind switch) comes back with its text and its reason. A field gone for good takes its text
 * along: once the render is over, an id that no field holds any more is dropped.
 */
export interface UnparsedTexts {
  /** In the order the texts came; reactive. */
  readonly byId: ReadonlyMap<string, UnparsedText>
  clear(): void
}

interface Store {
  byId: Map<string, UnparsedText>
  /** How many mounted fields have each input id. */
  holders: Map<string, number>
}

const KEY: InjectionKey<Store> = Symbol('unparsed texts')

/** The form's store, for the fields under it (`useUnparsedText`). */
export function provideUnparsedTexts(): UnparsedTexts {
  const store: Store = { byId: reactive(new Map()), holders: new Map() }
  provide(KEY, store)
  return { byId: store.byId, clear: () => store.byId.clear() }
}

/**
 * The form's unparsed texts, read in a component's setup: what the fields being mounted come
 * back with, so a layout opens what holds one. Empty outside a form that keeps them.
 */
export function unparsedTextsAround(): ReadonlyMap<string, UnparsedText> {
  return inject(KEY, null)?.byId ?? new Map()
}

/**
 * A field's side of the store, in its setup (`inputId` is read once: a field keeps its id).
 * `kept`: the text and reason a field with this id left behind, to start from instead of the
 * model; `hold` keeps text that does not parse, `release` drops it (a value, emptied, reset).
 * Outside a form that keeps them, nothing is kept and both do nothing.
 */
export function useUnparsedText(inputId: () => string): {
  kept: UnparsedText | undefined
  hold(text: string, error: string): void
  release(): void
} {
  const store = inject(KEY, null)
  if (store === null) return { kept: undefined, hold: () => {}, release: () => {} }
  const id = inputId()
  store.holders.set(id, (store.holders.get(id) ?? 0) + 1)
  onBeforeUnmount(() => {
    const left = (store.holders.get(id) ?? 1) - 1
    if (left > 0) store.holders.set(id, left)
    else store.holders.delete(id)
    // After the render: a field that came back with this id has taken the text up.
    void nextTick(() => {
      if (!store.holders.has(id)) store.byId.delete(id)
    })
  })
  return {
    kept: store.byId.get(id),
    hold: (text, error) => {
      store.byId.set(id, { text, error })
    },
    release: () => {
      store.byId.delete(id)
    },
  }
}
