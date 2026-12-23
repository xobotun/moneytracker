/**
 * A note as a list shows it, on one line: each run of newlines, with the blanks around it, becomes one
 * space (MTKR-378, TXN-11.17). Where a note is shown in full (the dialog) it keeps its newlines.
 */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]\s*/g, ' ')
}
