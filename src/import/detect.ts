import type { BalanceModel, ImportSource, ParsedFile, TextRun } from './types'
import { extractRuns, loadPdfjs, type PdfjsLike } from './pdfText'
import { revolutCsv } from './revolutCsv'
import { revolutPdf } from './revolutPdf'
import { revolutSavings } from './revolutSavings'
import { moneyloverCsv } from './moneylover/reader'

/** A file as the page read it: its name and bytes. */
export interface ReadFile {
  name: string
  bytes: ArrayBuffer
}

/**
 * One statement format: how to recognise it and how to read it. `balance_models`
 * says how each product's balance works, so the review finds a staged file's
 * models by its format (design §11.2). `fee_on_top` says whether a line's fee is
 * charged on top of its amount (the balance after it is the one before plus the
 * amount minus the fee), which the balance check's opening balance needs; every
 * format declares it, so none inherits Revolut's rule by accident.
 */
export interface FormatReader {
  format: ImportSource
  balance_models: Record<string, BalanceModel>
  fee_on_top: boolean
  recognises(file: ReadFile, text: string | null, runs: readonly TextRun[] | null): boolean
  read(file: ReadFile, text: string | null, runs: readonly TextRun[] | null): Promise<ParsedFile>
}

/** The readers in the order they are tried. A MoneyLover export needs its own nine columns, a Revolut CSV Revolut's: neither takes the other's file. */
export const READERS: FormatReader[] = [revolutCsv, revolutPdf, revolutSavings, moneyloverCsv]

/** The reader of a staged file's format; null for a file no reader knows. */
export function readerOf(format: string): FormatReader | null {
  return READERS.find((r) => r.format === format) ?? null
}

export interface ReadResult extends ParsedFile {
  content_hash: string
  /**
   * Why the file could not be read (a recognised format with bad data; for a PDF, also pdf.js not
   * loading); null otherwise. It may quote the statement's text: it is shown on the Import page
   * only, never logged, never put in the sync error state, never sent anywhere.
   */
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

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Reads a statement file with the first reader that recognises it. A CSV is read as text; a PDF
 * as the text runs pdf.js places (`loadPdfjs`, then `extractRuns`), outside any database
 * transaction: the caller reads every file before it writes anything. A PDF pdf.js cannot open
 * is listed as not recognised, as any file no reader knows; pdf.js failing to load lists it as
 * not readable, with the reason. `pdfjs` is for tests.
 */
export async function readStatement(
  file: ReadFile,
  pdfjs: () => Promise<PdfjsLike> = loadPdfjs,
): Promise<ReadResult> {
  const content_hash = await sha256Hex(file.bytes)
  let text: string | null = null
  let runs: TextRun[] | null = null
  if (isPdf(file.bytes)) {
    let lib: PdfjsLike
    try {
      lib = await pdfjs()
    } catch (e) {
      return unlisted(file, content_hash, 'Not readable', `pdf.js did not load: ${messageOf(e)}`)
    }
    try {
      runs = await extractRuns(file.bytes, lib)
    } catch {
      // Not a PDF pdf.js can open: no reader can know its format.
      return unlisted(file, content_hash, 'Not recognised', null)
    }
  } else {
    text = new TextDecoder('utf-8').decode(file.bytes)
  }
  const reader = READERS.find((r) => r.recognises(file, text, runs))
  if (reader) {
    // One unreadable file must not lose the others dropped with it (design §5).
    try {
      return { ...(await reader.read(file, text, runs)), content_hash, error: null }
    } catch (e) {
      return unlisted(file, content_hash, 'Not readable', messageOf(e))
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
