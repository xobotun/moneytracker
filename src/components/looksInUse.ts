import { getLooksRepository } from '@/db/init'
import type { ColourInUse, PictureInUse } from '@/db/repositories/LooksRepository'

// The looks in use across the app (TAGS-04.12), as the pickers offer them
// again: every colour picker its colours (ColourPicker.vue), the icon
// dialog's Image tab its pictures (ImageTab.vue). Read each time a picker
// opens; a failed read offers nothing more than the picker's own choices.

export async function readColoursInUse(): Promise<ColourInUse[]> {
  try {
    return await getLooksRepository().coloursInUse()
  } catch (e) {
    console.warn('Could not read the colours in use; the picker offers its presets only.', e)
    return []
  }
}

export async function readPicturesInUse(): Promise<PictureInUse[]> {
  try {
    return await getLooksRepository().picturesInUse()
  } catch (e) {
    console.warn('Could not read the pictures in use; the Image tab offers the upload only.', e)
    return []
  }
}

/** Who uses a look, for its title: "Revolut", "Food and Fun", "A, B, C and 2 more" (each name once). */
export function usersText(users: readonly string[]): string {
  const names = [...new Set(users)]
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}
