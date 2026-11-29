import type { BalanceModel, ImportSource, ParsedFile, TextRun } from './types'
import { revolutCsv } from './revolutCsv'

/** A file as the page read it: its name and bytes. */
export interface ReadFile {
  name: string
  bytes: ArrayBuffer
}

/**
 * One statement format: how to recognise it and how to read it. `balance_models`
 * says how each product's balance works, so the review finds a staged file's
 * models by its format (design §11.2).
 */
export interface FormatReader {
  format: ImportSource
  balance_models: Record<string, BalanceModel>
  recognises(file: ReadFile, text: string | null, runs: readonly TextRun[] | null): boolean
  read(file: ReadFile, text: string | null, runs: readonly TextRun[] | null): Promise<ParsedFile>
}

/** The readers in the order they are tried; the PDF and savings readers join them later. */
export const READERS: FormatReader[] = [revolutCsv]

export interface ReadResult extends ParsedFile {
  content_hash: string
  /** Why the file could not be read (a recognised format with bad data); null otherwise. */
  error: string | null
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function isPdf(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes, 0, Math.min(5, bytes.byteLength))
  return String.fromCharCode(...head) === '%PDF-'
}

/**
 * Reads a statement file with the first reader that recognises it. A CSV is read
 * as text; a PDF is listed as not recognised until a PDF reader exists.
 */
export async function readStatement(file: ReadFile): Promise<ReadResult> {
  const content_hash = await sha256Hex(file.bytes)
  const text = isPdf(file.bytes) ? null : new TextDecoder('utf-8').decode(file.bytes)
  const reader = READERS.find((r) => r.recognises(file, text, null))
  if (reader) {
    // One unreadable file must not lose the others dropped with it (design §5).
    try {
      return { ...(await reader.read(file, text, null)), content_hash, error: null }
    } catch (e) {
      return unlisted(file, content_hash, 'Not readable', e instanceof Error ? e.message : String(e))
    }
  }
  return unlisted(file, content_hash, 'Not recognised', null)
}

function unlisted(
  file: ReadFile,
  content_hash: string,
  note: string,
  error: string | null,
): ReadResult {
  return {
    format: 'unknown',
    lines: [],
    note,
    error,
    period: null,
    hints: {
      iban: null,
      card: null,
      currency: null,
      file_name: file.name,
      pockets: [],
      first_balance: null,
    },
    balance_models: {},
    content_hash,
  }
}
