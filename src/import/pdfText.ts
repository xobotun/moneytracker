// pdf.js for the PDF parsers (design §7.2, §7.3, §12): loading it, and the text
// runs it places on each page. The pdf.js chunk and its worker are in the
// service worker's precache, so a PDF reads offline from the first visit;
// loading them only when a PDF is read keeps them out of startup.
//
// The legacy build, not the modern one: the modern build calls `URL.parse`,
// `Map.prototype.getOrInsertComputed` and `Math.sumPrecise` unshimmed, which
// only the newest browsers have; the legacy build bundles shims for them. It
// still needs `Promise.withResolvers` (Chrome and Edge 119, Firefox 121,
// Safari 17.4).

import type { TextRun } from './types'

/** A text item of `getTextContent`: a run of text, or a marked-content mark (which has no text). */
export type PdfTextItemLike =
  | { str: string; transform: number[]; width: number }
  | { type: string; id?: string }

export interface PdfPageLike {
  getTextContent(): Promise<{ items: PdfTextItemLike[] }>
}

export interface PdfDocLike {
  numPages: number
  getPage(pageNumber: number): Promise<PdfPageLike>
}

/**
 * What the import uses of pdf.js: the real module, or a fake in tests. The
 * loading task's `destroy` ends the worker pdf.js starts for the document
 * (pdf.js 6 has no `destroy` on the document itself).
 */
export interface PdfjsLike {
  getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDocLike>; destroy(): Promise<void> }
}

let loading: Promise<PdfjsLike> | null = null

async function load(): Promise<PdfjsLike> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs
}

/**
 * pdf.js and its worker, loaded once. A failed load is forgotten, so the next
 * PDF tries again.
 */
export function loadPdfjs(): Promise<PdfjsLike> {
  loading ??= load().catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}

/** Reading order: by page, then top to bottom (PDF y grows upwards), then left to right. */
export function compareRuns(a: TextRun, b: TextRun): number {
  return a.page - b.page || b.y - a.y || a.x - b.x
}

/**
 * Every text run of a PDF in reading order: x and y are the transform's
 * translation (t[4], t[5]), the size its vertical scale (hypot(t[2], t[3])), in
 * PDF units. Runs of spaces only are dropped. pdf.js takes ownership of the
 * bytes it is given, so it gets a copy and the caller's buffer stays readable;
 * its worker is ended once the runs are read, or the PDF fails to open.
 */
export async function extractRuns(bytes: ArrayBuffer, pdfjs: PdfjsLike): Promise<TextRun[]> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) })
  try {
    const doc = await task.promise
    const runs: TextRun[] = []
    for (let page = 1; page <= doc.numPages; page++) {
      const content = await (await doc.getPage(page)).getTextContent()
      for (const item of content.items) {
        if (!('str' in item) || item.str.trim() === '') continue
        const t = item.transform
        runs.push({
          page,
          x: t[4] ?? 0,
          y: t[5] ?? 0,
          size: Math.hypot(t[2] ?? 0, t[3] ?? 0),
          width: item.width,
          text: item.str,
        })
      }
    }
    return runs.sort(compareRuns)
  } finally {
    await task.destroy()
  }
}
