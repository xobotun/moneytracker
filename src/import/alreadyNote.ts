/**
 * The notice for a dropped file whose bytes are already in the review (STMT-01.14): it names the
 * file already there when that has another name, so the user never wonders where a file went.
 */
export function alreadyNote(name: string, stagedAs: string | undefined): string {
  const same = stagedAs !== undefined && stagedAs !== name ? ` (same content as ${stagedAs})` : ''
  return `${name} is already in this review${same}`
}
