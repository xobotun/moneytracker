import type { MockInstance } from 'vitest'

/**
 * Everything the spied console methods were called with, as one text: strings as they are,
 * an `Error` with its name, message and stack (`JSON.stringify` turns an Error into `{}`, so a
 * logged error would pass a "nothing secret was logged" check), anything else as JSON.
 */
export function consoleText(spies: MockInstance[]): string {
  const part = (arg: unknown, seen = new Set<unknown>()): string => {
    if (arg instanceof Error) {
      return [arg.name, arg.message, arg.stack ?? '', 'cause' in arg ? part((arg as { cause: unknown }).cause, seen) : ''].join(' ')
    }
    if (typeof arg === 'string') return arg
    if (typeof arg === 'object' && arg !== null) {
      if (seen.has(arg)) return ''
      seen.add(arg)
      return Object.values(arg).map((v) => part(v, seen)).join(' ') + ' ' + safeJson(arg)
    }
    return String(arg)
  }
  return spies.flatMap((s) => s.mock.calls.flat().map((a) => part(a))).join('\n')
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}
