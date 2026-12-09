import { beforeEach, expect, it, vi } from 'vitest'

// pdf.js and its worker URL, mocked: each import of pdf.js is counted (and the
// next one fails while `failNext` is set), and every `workerSrc` set is kept.
const pdfjs = vi.hoisted(() => ({ failNext: false, imports: 0, workerSrcs: [] as string[] }))

function mockPdfjs() {
  pdfjs.imports++
  if (pdfjs.failNext) {
    pdfjs.failNext = false
    throw new Error('Failed to fetch dynamically imported module')
  }
  return {
    getDocument: () => ({
      promise: Promise.reject(new Error('not used')),
      destroy: async () => {},
    }),
    GlobalWorkerOptions: {
      set workerSrc(src: string) {
        pdfjs.workerSrcs.push(src)
      },
    },
  }
}

beforeEach(() => {
  // A fresh pdfText.ts (nothing loaded yet) and fresh mocks, whose factories
  // run again on the next import (a `vi.mock` keeps its first result).
  vi.resetModules()
  vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', mockPdfjs)
  vi.doMock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({
    default: '/moneytracker/assets/pdf.worker.min-AbC123.mjs',
  }))
  pdfjs.failNext = false
  pdfjs.imports = 0
  pdfjs.workerSrcs = []
})

it('loads pdf.js once and points it at its worker', async () => {
  const { loadPdfjs } = await import('../pdfText')

  const [first, second] = await Promise.all([loadPdfjs(), loadPdfjs()])
  const later = await loadPdfjs()

  expect(pdfjs.imports).toBe(1)
  expect(pdfjs.workerSrcs).toEqual(['/moneytracker/assets/pdf.worker.min-AbC123.mjs'])
  // Booleans: a failure message cannot print the mocked module.
  expect([second === first, later === first]).toEqual([true, true])
})

it('tries again after a failed load', async () => {
  pdfjs.failNext = true
  const { loadPdfjs } = await import('../pdfText')

  // Vitest wraps the factory's error in its own, as its cause.
  await expect(loadPdfjs()).rejects.toHaveProperty(
    'cause.message',
    'Failed to fetch dynamically imported module',
  )
  expect(pdfjs.imports).toBe(1)
  const loaded = await loadPdfjs()

  expect(typeof loaded.getDocument).toBe('function')
  expect(pdfjs.imports).toBe(2)
  expect(pdfjs.workerSrcs).toEqual(['/moneytracker/assets/pdf.worker.min-AbC123.mjs'])
})
