import { v5, v7 } from 'uuid'

/**
 * A branded string type for UUIDs. Identical to `string` at runtime, but
 * distinct at compile time so plain strings cannot be passed where a UUID
 * is expected. Use {@link newId} to mint a fresh UUID or {@link asUuid} to
 * adopt an existing UUID string from outside the system (DB rows, URL
 * params, deserialized payloads).
 */
export type UUID = string & { readonly __brand: 'UUID' }

/** Generate a UUIDv7. Time-ordered, suitable as a primary key that also sorts chronologically. */
export function newId(): UUID {
  return v7() as UUID
}

/**
 * Namespace for {@link nameBasedId}. Never change it: ids derived from it are
 * persisted and synced, so a new namespace would split every such row in two.
 */
const NAME_BASED_ID_NAMESPACE = 'a0e251d4-54ed-4f58-91f4-8a340471f22f'

/**
 * Derive a stable UUIDv5 from a natural key. The same key yields the same id
 * on every device, so two devices creating "the same" row produce one row
 * that sync merges by primary key instead of two rows that collide.
 */
export function nameBasedId(...keyParts: string[]): UUID {
  // JSON-encode the parts so ('a|b', 'c') and ('a', 'b|c') stay distinct.
  return v5(JSON.stringify(keyParts), NAME_BASED_ID_NAMESPACE) as UUID
}

/**
 * A UUIDv7-shaped id that is also name-based: its 48-bit millisecond time is
 * `at`, and its other bits come from the name hash of `keyParts` (the one
 * {@link nameBasedId} makes, without its version and variant bits). The same
 * moment and key yield the same id on every device, and the ids sort by `at`
 * among {@link newId}'s. A transaction an import creates takes it, at its
 * line's moment (`importTransactionId`, src/import/keys.ts), so the GitHub CSV
 * files, sliced by id order, place imported rows by time as they do typed ones.
 * Both halves are Pavel's (2026-12-01): imported history gets older ids, the
 * line's own moment, the same on every device; and no existing id is ever
 * rewritten, since an id is a primary key. A row's id is made once, when the
 * row is created, and kept for good.
 */
export function timedNameBasedId(at: Date, ...keyParts: string[]): UUID {
  const ms = at.getTime()
  if (!Number.isInteger(ms) || ms < 0 || ms >= 2 ** 48) {
    throw new Error(
      `A time-ordered id needs a moment from 1970 within 48 bits of milliseconds: ${String(at)}`,
    )
  }
  const hash = nameBasedId(...keyParts).replace(/-/g, '')
  // The hash's own bits: its version digit (12) and the digit holding its variant (16) left out.
  const bits = hash.slice(0, 12) + hash.slice(13, 16) + hash.slice(17)
  const time = ms.toString(16).padStart(12, '0')
  const variant = ((parseInt(bits[3]!, 16) & 0x3) | 0x8).toString(16)
  const rest = bits.slice(4, 19)
  return `${time.slice(0, 8)}-${time.slice(8, 12)}-7${bits.slice(0, 3)}-${variant}${rest.slice(0, 3)}-${rest.slice(3)}` as UUID
}

/** Adopt an existing string as a UUID (trust-the-caller cast, no validation). */
export function asUuid(value: string): UUID {
  return value as UUID
}
