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

/** What rendering a page needs of pdf.js's `getViewport` and `render` (the text-only fakes leave them out). */
export interface PdfViewportLike {
  width: number
  height: number
}

export interface PdfPageLike {
  getTextContent(): Promise<{ items: PdfTextItemLike[] }>
  getViewport?(params: { scale: number }): PdfViewportLike
  // Method syntax: its parameter is checked loosely, so pdf.js's own `PageViewport` fits the one `getViewport` gives.
  render?(params: {
    canvas: HTMLCanvasElement
    canvasContext: CanvasRenderingContext2D
    viewport: never
    transform?: number[]
  }): { promise: Promise<void> }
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

/**
 * The render scale of a crop: pdf.js units are points. The crop is shown at half its pixels
 * (PdfCrop.vue), 1.5 times the PDF's size, which stays sharp on a 2x screen.
 */
const CROP_SCALE = 3
/** Room above and below the row's text, in PDF units, so the glyphs are not cut. */
const CROP_PADDING = 4

/**
 * The band of a page a row sits in (`area`: the page, and the row's top and bottom in PDF units,
 * y growing upwards, as `extractRuns` gives them), drawn by pdf.js onto a canvas as wide as the
 * page. pdf.js takes ownership of the bytes it is given, so it gets a copy; its worker is ended
 * once the band is drawn, or the drawing fails.
 */
export async function renderArea(
  bytes: ArrayBuffer,
  area: { page: number; top: number; bottom: number },
  pdfjs: PdfjsLike,
): Promise<HTMLCanvasElement> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) })
  try {
    const doc = await task.promise
    const page = await doc.getPage(area.page)
    if (!page.getViewport || !page.render) throw new Error('This pdf.js cannot draw a page.')
    const viewport = page.getViewport({ scale: CROP_SCALE })
    // The viewport's y grows downwards: the band starts at the page's height minus the row's top.
    const fromTop = Math.max(0, viewport.height - (area.top + CROP_PADDING) * CROP_SCALE)
    const height = Math.max(1, Math.ceil((area.top - area.bottom + 2 * CROP_PADDING) * CROP_SCALE))
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = height
    const canvasContext = canvas.getContext('2d')
    if (canvasContext === null) throw new Error('The canvas has no 2d context.')
    await page.render({
      canvas,
      canvasContext,
      viewport: viewport as never,
      transform: [1, 0, 0, 1, 0, -fromTop],
    }).promise
    return canvas
  } finally {
    await task.destroy()
  }
}
