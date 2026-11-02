import { computed, onBeforeUnmount, ref, watch } from 'vue'

/** What a field's text says: a value, none (null), or why it is no value (`error`). */
export interface ParsedText<T> {
  value: T | null
  error: string | null
}

/**
 * The text of a one-line field that is committed, not read keystroke by keystroke (as
 * `AmountInput` does it, for `DateInput` and `TimeInput`): on blur, on Enter, or at once by
 * `commit()` (Save), so typing passes through texts that already read as values ("2026-10-1" on
 * the way to "2026-10-15") without taking them. `commit(text)` commits that text, as a pick from a
 * list does. A committed value is written back in its canonical form (`textOf`) and goes up as
 * `onCommit`, also when it equals the model (typed over a derived value, it becomes typed); text
 * that is no value stays as typed, its reason goes up as `onError`, and `onCommit(null)`. Text
 * typed and not committed yet is `onPending`. A new model shows only while nothing is typed and no
 * error stands; `revert()` drops both and shows the model. When the field goes, its error and
 * pending text are taken back.
 */
export function useCommittedText<T>(options: {
  model: () => T | null
  textOf: (value: T) => string
  parse: (text: string) => ParsedText<T>
  onCommit: (value: T | null) => void
  onError: (reason: string | null) => void
  onPending: (pending: boolean) => void
}) {
  const shown = () => {
    const value = options.model()
    return value === null ? '' : options.textOf(value)
  }
  const text = ref(shown())
  /** The text as last committed or shown: typing past it is pending. */
  const settled = ref(text.value)
  const pending = computed(() => text.value !== settled.value)
  const error = ref<string | null>(null)

  watch(pending, (now) => options.onPending(now))
  watch(shown, (next) => {
    if (!pending.value && error.value === null) text.value = settled.value = next
  })

  function setError(next: string | null): void {
    if (next === error.value) return
    error.value = next
    options.onError(next)
  }

  function commit(next?: string): void {
    if (next !== undefined) text.value = next
    else if (!pending.value) return
    settled.value = text.value
    const parsed = options.parse(text.value)
    setError(parsed.error)
    if (parsed.value !== null) text.value = settled.value = options.textOf(parsed.value)
    options.onCommit(parsed.value)
  }

  function revert(): void {
    setError(null)
    text.value = settled.value = shown()
  }

  function onEnter(event: KeyboardEvent): void {
    if (!event.isComposing) commit()
  }

  onBeforeUnmount(() => {
    if (error.value !== null) options.onError(null)
    if (pending.value) options.onPending(false)
  })

  return { text, error, commit, revert, onEnter }
}
