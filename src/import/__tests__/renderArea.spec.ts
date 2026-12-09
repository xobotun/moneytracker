import { describe, expect, it, vi } from 'vitest'
import { renderArea, type PdfjsLike } from '../pdfText'

/** A fake pdf.js page 600 units wide and 800 high that records how it was drawn. */
function fake(opts: { fail?: boolean } = {}) {
  const calls = { received: [] as Uint8Array[], scale: 0, transform: [] as number[], destroyed: 0 }
  const pdfjs: PdfjsLike = {
    getDocument({ data }) {
      calls.received.push(data)
      return {
        promise: Promise.resolve({
          numPages: 2,
          getPage: async () => ({
            getTextContent: async () => ({ items: [] }),
            getViewport: ({ scale }: { scale: number }) => {
              calls.scale = scale
              return { width: 600 * scale, height: 800 * scale }
            },
            render: ({ transform }: { transform?: number[] }) => {
              calls.transform = transform ?? []
              return {
                promise: opts.fail ? Promise.reject(new Error('draw failed')) : Promise.resolve(),
              }
            },
          }),
        }),
        destroy: async () => {
          calls.destroyed++
        },
      }
    },
  }
  return { pdfjs, calls }
}

describe('renderArea', () => {
  it('draws the band between the row top and bottom, as wide as the page', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
    const { pdfjs, calls } = fake()
    const bytes = new Uint8Array([7, 8]).buffer
    const canvas = await renderArea(bytes, { page: 2, top: 640, bottom: 612 }, pdfjs)
    expect(canvas.width).toBe(1800)
    // (28 + 2 × 4 padding) × scale 3
    expect(canvas.height).toBe(108)
    // The band starts (800 − 644) × 3 below the page's top.
    expect(calls.transform).toEqual([1, 0, 0, 1, 0, -468])
    expect([...calls.received[0]!]).toEqual([7, 8])
    expect(new Uint8Array(bytes)[0]).toBe(7)
    expect(calls.destroyed).toBe(1)
  })

  it('ends the worker when drawing fails', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never)
    const { pdfjs, calls } = fake({ fail: true })
    await expect(
      renderArea(new ArrayBuffer(2), { page: 1, top: 100, bottom: 90 }, pdfjs),
    ).rejects.toThrow('draw failed')
    expect(calls.destroyed).toBe(1)
  })
})
