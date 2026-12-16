/** Which file in the review a dropped file matches, and by what (STMT-01.6, STMT-01.15). */
export interface SameAs {
  /** The staged file's name. */
  as: string
  /** `bytes`: the same bytes; `data`: other bytes (another export, a PDF's metadata), the same statement. */
  by: 'bytes' | 'data'
}

/**
 * The notice for a dropped file not added because the review holds it already: it names the file
 * already there when that has another name or the bytes differ, so the user never wonders where a
 * file went (STMT-01.14, STMT-01.15).
 */
export function alreadyNote(name: string, same: SameAs | undefined): string {
  if (same === undefined || (same.by === 'bytes' && same.as === name)) {
    return `${name} is already in this review`
  }
  const what = same.by === 'bytes' ? 'content' : 'data'
  return `${name} is already in this review (same ${what} as ${same.as})`
}
