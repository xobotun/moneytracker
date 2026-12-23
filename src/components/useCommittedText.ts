import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import type { SteppedText } from '@/transactions/entryInput'
import { useUnparsedText } from './unparsedTexts'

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
 * error stands. When the field goes, its error and pending text are taken back; text that is no
 * value stays with the form, by `inputId` (`useUnparsedText`), and a field that comes back with
 * that id starts from it and its reason.
 */
export function useCommittedText<T>(options: {
  inputId: () => string
  model: () => T | null
  textOf: (value: T) => string
  parse: (text: string) => ParsedText<T>
  onCommit: (value: T | null) => void
  onError: (reason: string | null) => void
  onPending: (pending: boolean) => void
  /** Up and Down change the segment under the caret (`onArrow`); absent: the keys are left alone. */
  step?: (text: string, caret: number, delta: 1 | -1) => SteppedText | null
}) {
  const shown = () => {
    const value = options.model()
    return value === null ? '' : options.textOf(value)
  }
  const unparsed = useUnparsedText(options.inputId)
  const text = ref(unparsed.kept?.text ?? shown())
  /** The text as last committed or shown: typing past it is pending. */
  const settled = ref(text.value)
  const pending = computed(() => text.value !== settled.value)
  const error = ref<string | null>(null)

  watch(pending, (now) => options.onPending(now))
  watch(shown, (next) => {
    if (!pending.value && error.value === null) text.value = settled.value = next
  })

  function setError(next: string | null): void {
    if (next === null) unparsed.release()
    else unparsed.hold(text.value, next)
    if (next === error.value) return
    error.value = next
    options.onError(next)
  }
  // Back with the text it held (a layout swap): it says why again.
  if (unparsed.kept) setError(unparsed.kept.error)

  function commit(next?: string): void {
    if (next !== undefined) text.value = next
    else if (!pending.value) return
    settled.value = text.value
    const parsed = options.parse(text.value)
    setError(parsed.error)
    if (parsed.value !== null) text.value = settled.value = options.textOf(parsed.value)
    options.onCommit(parsed.value)
  }

  /**
   * Enter confirms text typed since the last commit and stops there (prevented): a form saves on
   * the next Enter, which finds nothing to confirm.
   */
  function onEnter(event: KeyboardEvent): void {
    if (event.isComposing || !pending.value) return
    commit()
    event.preventDefault()
  }

  /**
   * Up and Down (MTKR-376): the segment under the caret goes one step and is committed at once,
   * left selected so the next press steps it again. Only these keys alone, and only while the text
   * reads as a value; else the key is left to the browser. It is stopped here: no other control
   * hears it.
   */
  function onArrow(event: KeyboardEvent): void {
    if (!options.step || event.isComposing) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const field = event.target as HTMLInputElement
    const stepped = options.step(text.value, field.selectionStart ?? 0, event.key === 'ArrowUp' ? 1 : -1)
    if (stepped === null) return
    event.preventDefault()
    event.stopPropagation()
    commit(stepped.text)
    void nextTick(() => field.setSelectionRange(stepped.start, stepped.end))
  }

  onBeforeUnmount(() => {
    if (error.value !== null) options.onError(null)
    if (pending.value) options.onPending(false)
  })

  return { text, error, commit, onEnter, onArrow }
}
