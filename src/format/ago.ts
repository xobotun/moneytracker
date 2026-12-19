/**
 * How long before `now` the moment `at` was, in words: "just now" under a minute, then whole
 * minutes, hours or days, rounded down ("5 minutes ago", "1 hour ago", "3 days ago"). A moment
 * after `now` (another device's clock ahead) reads "just now".
 */
export function timeAgo(at: Date, now: Date): string {
  const seconds = Math.floor((now.getTime() - at.getTime()) / 1000)
  if (!(seconds >= 60)) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return plural(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return plural(hours, 'hour')
  return plural(Math.floor(hours / 24), 'day')
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`
}
