// The phone layout's chips (DialogFieldsPhone.vue): which chip fields are open above the row, and
// how a chip, a removed Accounted-for day or a refused Save opens or focuses one.
import { nextTick, reactive, type Ref } from 'vue'
import { unparsedTextsAround } from '@/components/unparsedTexts'
import { chipId, type ChipField } from './EntryChips.vue'
import { INPUT_IDS } from './inputIds'

/** The inputs in each chip's field; a tapped chip focuses the first (When: the date). */
const CHIP_INPUTS: Record<ChipField, readonly string[]> = {
  when: [INPUT_IDS.date, INPUT_IDS.time],
  place: [INPUT_IDS.place],
  journey: [INPUT_IDS.journey],
  tags: [INPUT_IDS.tags],
  note: [INPUT_IDS.note],
  override: [INPUT_IDS.override],
}

/** `secondField`: the second amount, whose dashed Button `reveal` turns into the field (F4). */
export function usePhoneChips(secondField: Ref<{ open(): Promise<void> }[]>) {
  /** The chips whose field is open, above the row. */
  const opened = reactive(new Set<ChipField>())

  // A field that holds text the dialog kept (typed on the PC, before the layouts swapped) shows it.
  const unparsed = unparsedTextsAround()
  for (const field of Object.keys(CHIP_INPUTS) as ChipField[]) {
    if (CHIP_INPUTS[field].some((id) => unparsed.has(id))) opened.add(field)
  }

  async function openChip(field: ChipField): Promise<void> {
    opened.add(field)
    await nextTick()
    document.getElementById(CHIP_INPUTS[field][0]!)?.focus()
  }

  /** Remove took the day away: its field closes, and the focus goes back to its chip. */
  async function closeOverride(): Promise<void> {
    opened.delete('override')
    await nextTick()
    document.getElementById(chipId('override'))?.focus()
  }

  /**
   * Shows the input a refused Save is about to focus: the second amount's dashed Button turns into
   * the field (F4); a field behind a chip opens the chip.
   */
  async function reveal(inputId: string): Promise<void> {
    if (inputId === INPUT_IDS.secondAmount) {
      await secondField.value[0]?.open()
      return
    }
    const field = (Object.keys(CHIP_INPUTS) as ChipField[]).find((f) =>
      CHIP_INPUTS[f].includes(inputId),
    )
    if (field === undefined || opened.has(field)) return
    opened.add(field)
    await nextTick()
  }

  return { opened, openChip, closeOverride, reveal }
}
