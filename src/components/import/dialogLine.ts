// The transaction dialog's view of a line of the import's review (page plan, Task P6): the line's
// kept edit, else its preview, with what each field was guessed from, the bank's raw line, how
// many other lines share its text and the merchant its text names. Page Task P6 fills this in.
import type { ImportDialogLine } from '@/views/useTransactionDialog'

/** The dialog's line for the review line that holds `ref`; null when no line holds it (and until P6). */
export function dialogLineOf(ref: string): ImportDialogLine | null {
  void ref
  return null
}
